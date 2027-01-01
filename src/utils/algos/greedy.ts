import type { Interviewee, Interviewer, ScheduledInterview } from "../../types";
import { checkRestrictions, getAllTimeSlots, getGroupLimits, intersectRange, isOverlapping, parseTimeSlot, pickParticipants } from "../schedulerUtils";

interface TimeRange {
    start: number;
    end: number;
}

// 將可用時段轉成合併後的時間範圍（相鄰或重疊的時段視為連續），無法解析的時段會被忽略
const toTimeRanges = (availability: string[] | string): TimeRange[] => {
    if (!Array.isArray(availability)) return [];
    const ranges = availability
        .map((slot) => {
            const { start, end } = parseTimeSlot(slot);
            return { start: start.getTime(), end: end.getTime() };
        })
        .filter(({ start, end }) => start < end) // NaN 也會在這裡被濾掉
        .sort((a, b) => a.start - b.start);

    const merged: TimeRange[] = [];
    for (const range of ranges) {
        const last = merged[merged.length - 1];
        if (last && range.start <= last.end) {
            last.end = Math.max(last.end, range.end);
        } else {
            merged.push(range);
        }
    }
    return merged;
};

/**
 * 貪婪配對。不會修改傳入的面試官與應試者，相同輸入必定得到相同結果。
 */
export const optimizedGreedyMatching = (
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    groupRestrictions: Map<string, { min: number; max: number }>
) => {
    const reasons: string[] = [];
    const interviews: ScheduledInterview[] = [];

    const ranges = new Map<Interviewer | Interviewee, TimeRange[]>();
    [...interviewers, ...interviewees].forEach((person) => ranges.set(person, toTimeRanges(person.availability)));
    const hasAvailability = (person: Interviewer | Interviewee) => ranges.get(person)!.length > 0;

    const validInterviewers = interviewers.filter(hasAvailability);
    const validInterviewees = interviewees.filter(hasAvailability);
    interviewers.filter((i) => !hasAvailability(i)).forEach((i) => reasons.push(`面試官 ${i.name} 沒有可用時段`));
    interviewees.filter((i) => !hasAvailability(i)).forEach((i) => reasons.push(`應試者 ${i.name} 沒有可用時段`));

    // 每個時段有哪些人「完整」有空
    const slots = getAllTimeSlots(validInterviewers, validInterviewees)
        .map((timeSlot) => {
            const { start, end } = parseTimeSlot(timeSlot);
            const isFree = (person: Interviewer | Interviewee) =>
                ranges.get(person)!.some((range) => range.start <= start.getTime() && end.getTime() <= range.end);
            return {
                timeSlot,
                start: start.getTime(),
                interviewers: validInterviewers.filter(isFree),
                interviewees: validInterviewees.filter(isFree),
            };
        })
        // 優先安排可用人數最少的時段，人數相同則按時間排序
        .sort((a, b) => a.interviewers.length + a.interviewees.length - (b.interviewers.length + b.interviewees.length) || a.start - b.start);
    const slotByTime = new Map(slots.map((slot) => [slot.timeSlot, slot]));

    // 每位面試官的場次與剩餘時段
    const assignmentCounts = new Map<string, number>(interviewers.map((i) => [i.id, 0]));
    const remaining = new Map<string, string[]>(interviewers.map((i) => [i.id, Array.isArray(i.availability) ? [...i.availability] : []]));
    const assign = (interviewer: Interviewer, timeSlot: string) => {
        assignmentCounts.set(interviewer.id, assignmentCounts.get(interviewer.id)! + 1);
        remaining.set(
            interviewer.id,
            remaining.get(interviewer.id)!.filter((slot) => !isOverlapping(slot, timeSlot))
        );
    };
    // 該時段仍有空的面試官，場次少的優先，其次是剩餘時段少的
    const getFreeInterviewers = (timeSlot: string) =>
        slotByTime
            .get(timeSlot)!
            .interviewers.filter(
                (interviewer) =>
                    !interviews.some(
                        (interview) =>
                            interview.interviewers.some((i) => i.id === interviewer.id) &&
                            isOverlapping(`${interview.startTime}/${interview.endTime}`, timeSlot)
                    )
            )
            .sort(
                (a, b) =>
                    assignmentCounts.get(a.id)! - assignmentCounts.get(b.id)! || remaining.get(a.id)!.length - remaining.get(b.id)!.length
            );

    // 同一場只排相同職位的應試者
    const pools = new Map<string, Interviewee[]>();
    validInterviewees.forEach((interviewee) => {
        const key = interviewee.position || "未指定";
        pools.set(key, [...(pools.get(key) || []), interviewee]);
    });

    const assignedIntervieweeIds = new Set<string>();
    const intervieweeLimits = getGroupLimits(groupRestrictions, "interviewees");
    for (const [position, pool] of pools) {
        // 應試者的職位限制只套用在該職位的場次，並與「所有」的限制同時成立
        const poolRestrictions = new Map([...groupRestrictions].filter(([key]) => !key.startsWith("interviewees:")));
        poolRestrictions.set("interviewees:所有", intersectRange(intervieweeLimits.total, intervieweeLimits.byPosition.get(position)));

        const poolIds = new Set(pool.map((i) => i.id));
        for (const slot of slots) {
            const availableInterviewees = slot.interviewees
                .filter((i) => poolIds.has(i.id) && !assignedIntervieweeIds.has(i.id))
                .sort((a, b) => a.availability.length - b.availability.length); // 可用時段少的優先
            if (availableInterviewees.length === 0) continue;

            const result = checkRestrictions(poolRestrictions, getFreeInterviewers(slot.timeSlot), availableInterviewees);
            if (!result.valid) {
                reasons.push(result.reason);
                continue;
            }

            const [startTime, endTime] = slot.timeSlot.split("/");
            interviews.push({
                interviewers: result.interviewers.map((i) => ({ id: i.id, name: i.name, position: i.position })),
                interviewees: result.interviewees.map((i) => ({ id: i.id, name: i.name, position: i.position })),
                startTime,
                endTime,
            });
            result.interviewees.forEach((i) => assignedIntervieweeIds.add(i.id));
            result.interviewers.forEach((i) => assign(i, slot.timeSlot));
        }
    }

    // 在不超過總數與各職位上限的前提下，用仍有空的面試官補滿每一場
    const interviewerLimits = getGroupLimits(groupRestrictions, "interviewers");
    for (const interview of interviews) {
        const timeSlot = `${interview.startTime}/${interview.endTime}`;
        const added = pickParticipants(getFreeInterviewers(timeSlot), interviewerLimits, interviewerLimits.total.max, interview.interviewers);
        interview.interviewers.push(...added.map((i) => ({ id: i.id, name: i.name, position: i.position })));
        added.forEach((i) => assign(i, timeSlot));
    }

    const unmatchedInterviewees = interviewees.filter((i) => !assignedIntervieweeIds.has(i.id));
    unmatchedInterviewees.filter(hasAvailability).forEach((i) => reasons.push(`無法為應試者 ${i.name} 找到符合限制條件的時段`));

    return {
        interviews: interviews.map((interview, index) => ({ ...interview, id: index + 1 })),
        unmatched: {
            // 面試官沒有場次上限，因此回傳所有面試官與其剩餘時段
            interviewers: validInterviewers.map((i) => ({ ...i, availability: remaining.get(i.id)! })),
            interviewees: unmatchedInterviewees,
            reasons,
        },
    };
};
