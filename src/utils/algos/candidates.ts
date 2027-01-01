import type { Interviewee, Interviewer, ScheduledInterview } from "../../types";
import type { ScheduleResult } from "../schedulerUtils";
import { getAllTimeSlots, getGroupLimits, intersectRange, isOverlapping, parseTimeSlot } from "../schedulerUtils";

type Restrictions = Map<string, { min: number; max: number }>;

interface TimeRange {
    start: number;
    end: number;
}

export interface CandidateSlot extends TimeRange {
    timeSlot: string;
    interviewers: Interviewer[];
    interviewees: Interviewee[];
}

export interface PositionPool {
    position: string;
    ids: Set<string>;
    limits: { min: number; max: number };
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
 * 找出所有候選時段，以及每個時段「完整」有空的人
 */
export const getCandidates = (interviewers: Interviewer[], interviewees: Interviewee[]) => {
    const ranges = new Map<Interviewer | Interviewee, TimeRange[]>();
    [...interviewers, ...interviewees].forEach((person) => ranges.set(person, toTimeRanges(person.availability)));
    const hasAvailability = (person: Interviewer | Interviewee) => ranges.get(person)!.length > 0;

    const validInterviewers = interviewers.filter(hasAvailability);
    const validInterviewees = interviewees.filter(hasAvailability);
    const slots: CandidateSlot[] = getAllTimeSlots(validInterviewers, validInterviewees)
        .map((timeSlot) => {
            const { start, end } = parseTimeSlot(timeSlot);
            return { timeSlot, start: start.getTime(), end: end.getTime() };
        })
        .filter(({ start, end }) => start < end)
        .map((slot) => {
            const isFree = (person: Interviewer | Interviewee) =>
                ranges.get(person)!.some((range) => range.start <= slot.start && slot.end <= range.end);
            return { ...slot, interviewers: validInterviewers.filter(isFree), interviewees: validInterviewees.filter(isFree) };
        });
    return { validInterviewers, validInterviewees, slots };
};

/**
 * 同一場只排相同職位的應試者，因此依職位分組。
 * 應試者的職位限制只套用在該職位的場次，並與「所有」的限制同時成立。
 */
export const getPositionPools = (interviewees: Interviewee[], restrictions: Restrictions): PositionPool[] => {
    const { total, byPosition } = getGroupLimits(restrictions, "interviewees");
    const pools = new Map<string, PositionPool>();
    interviewees.forEach((interviewee) => {
        const position = interviewee.position || "未指定";
        if (!pools.has(position)) {
            pools.set(position, { position, ids: new Set(), limits: intersectRange(total, byPosition.get(position)) });
        }
        pools.get(position)!.ids.add(interviewee.id);
    });
    return [...pools.values()];
};

export const toParticipant = ({ id, name, position }: Interviewer | Interviewee) => ({ id, name, position });

/**
 * 由排定的場次整理出完整結果，包含未配對的應試者與面試官的剩餘時段
 */
export const buildResult = (
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    interviews: ScheduledInterview[],
    reasons: string[] = []
): Pick<ScheduleResult, "interviews" | "unmatched"> => {
    const { validInterviewers, validInterviewees } = getCandidates(interviewers, interviewees);
    const assignedIds = new Set(interviews.flatMap((interview) => interview.interviewees.map((i) => i.id)));
    const withAvailability = new Set<Interviewer | Interviewee>([...validInterviewers, ...validInterviewees]);
    const unmatchedInterviewees = interviewees.filter((i) => !assignedIds.has(i.id));

    const remaining = (interviewer: Interviewer) => {
        const busy = interviews
            .filter((interview) => interview.interviewers.some((i) => i.id === interviewer.id))
            .map((interview) => `${interview.startTime}/${interview.endTime}`);
        return [interviewer.availability].flat().filter((slot) => !busy.some((busySlot) => isOverlapping(slot, busySlot)));
    };

    return {
        interviews: interviews.map((interview, index) => ({ ...interview, id: index + 1 })),
        unmatched: {
            // 面試官沒有場次上限，因此回傳所有面試官與其剩餘時段
            interviewers: validInterviewers.map((i) => ({ ...i, availability: remaining(i) })),
            interviewees: unmatchedInterviewees,
            reasons: [
                ...interviewers.filter((i) => !withAvailability.has(i)).map((i) => `面試官 ${i.name} 沒有可用時段`),
                ...interviewees.filter((i) => !withAvailability.has(i)).map((i) => `應試者 ${i.name} 沒有可用時段`),
                ...reasons,
                ...unmatchedInterviewees.filter((i) => withAvailability.has(i)).map((i) => `無法為應試者 ${i.name} 找到符合限制條件的時段`),
            ],
        },
    };
};
