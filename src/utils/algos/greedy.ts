import type { Interviewee, Interviewer, ScheduledInterview } from "../../types";
import { checkRestrictions, getGroupLimits, isOverlapping, pickParticipants } from "../schedulerUtils";
import { buildResult, getCandidates, getPositionPools, toParticipant } from "./candidates";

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

    const { validInterviewees, slots } = getCandidates(interviewers, interviewees);
    // 優先安排可用人數最少的時段，人數相同則按時間排序
    slots.sort((a, b) => a.interviewers.length + a.interviewees.length - (b.interviewers.length + b.interviewees.length) || a.start - b.start);
    const slotByTime = new Map(slots.map((slot) => [slot.timeSlot, slot]));

    // 每位面試官的場次與剩餘時段
    const assignmentCounts = new Map<string, number>(interviewers.map((i) => [i.id, 0]));
    const remaining = new Map<string, string[]>(interviewers.map((i) => [i.id, [i.availability].flat()]));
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

    const assignedIntervieweeIds = new Set<string>();
    for (const pool of getPositionPools(validInterviewees, groupRestrictions)) {
        const poolRestrictions = new Map([...groupRestrictions].filter(([key]) => !key.startsWith("interviewees:")));
        poolRestrictions.set("interviewees:所有", pool.limits);

        for (const slot of slots) {
            const availableInterviewees = slot.interviewees
                .filter((i) => pool.ids.has(i.id) && !assignedIntervieweeIds.has(i.id))
                .sort((a, b) => a.availability.length - b.availability.length); // 可用時段少的優先
            if (availableInterviewees.length === 0) continue;

            const result = checkRestrictions(poolRestrictions, getFreeInterviewers(slot.timeSlot), availableInterviewees);
            if (!result.valid) {
                reasons.push(result.reason);
                continue;
            }

            const [startTime, endTime] = slot.timeSlot.split("/");
            interviews.push({
                interviewers: result.interviewers.map(toParticipant),
                interviewees: result.interviewees.map(toParticipant),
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
        interview.interviewers.push(...added.map(toParticipant));
        added.forEach((i) => assign(i, timeSlot));
    }

    return buildResult(interviewers, interviewees, interviews, reasons);
};
