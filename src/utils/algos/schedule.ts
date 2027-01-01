import type { Highs } from "highs";
import type { Interviewee, Interviewer } from "../../types";
import type { ScheduleResult } from "../schedulerUtils";
import { optimizedGreedyMatching } from "./greedy";
import { ilpMatching } from "./ilp";

type Restrictions = Map<string, { min: number; max: number }>;

export const SOLVER_TIME_LIMIT_MS = 10_000;

export function scheduleGreedy(interviewers: Interviewer[], interviewees: Interviewee[], groupRestrictions: Restrictions): ScheduleResult {
    return { ...optimizedGreedyMatching(interviewers, interviewees, groupRestrictions), method: "greedy" };
}

const countAssigned = ({ interviews }: ScheduleResult) => interviews.reduce((total, interview) => total + interview.interviewees.length, 0);

/**
 * 以整數規劃排程。求解器載入失敗、出錯或時間內找不到更好的解時，改用貪婪配對的結果。
 */
export async function scheduleInterviews(
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    groupRestrictions: Restrictions,
    loadSolver: () => Promise<Highs>,
    timeLimitMs = SOLVER_TIME_LIMIT_MS
): Promise<ScheduleResult> {
    const greedy = scheduleGreedy(interviewers, interviewees, groupRestrictions);
    try {
        const solved = ilpMatching(await loadSolver(), interviewers, interviewees, groupRestrictions, timeLimitMs);
        if (!solved) return greedy;

        const { optimal, ...schedule } = solved;
        if (optimal) return { ...schedule, method: "optimal" };

        const result: ScheduleResult = { ...schedule, method: "timeLimit" };
        const gain = countAssigned(result) - countAssigned(greedy) || greedy.interviews.length - result.interviews.length;
        return gain >= 0 ? result : greedy;
    } catch (error) {
        console.error("整數規劃求解失敗，改用貪婪配對：", error);
        return greedy;
    }
}
