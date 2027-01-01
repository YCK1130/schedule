import type { Interviewee, Interviewer } from "../../types";
import type { ScheduleResult } from "../schedulerUtils";
import { scheduleGreedy, SOLVER_TIME_LIMIT_MS } from "./schedule";

export interface ScheduleRequest {
    interviewers: Interviewer[];
    interviewees: Interviewee[];
    groupRestrictions: Map<string, { min: number; max: number }>;
}

// 求解時間之外，另外保留下載與啟動求解器的時間
const WORKER_TIMEOUT_MS = SOLVER_TIME_LIMIT_MS + 20_000;

/**
 * 在 Web Worker 中排程，避免畫面卡住。Worker 失敗或逾時會改用貪婪配對。
 * 回傳取消函式；取消後不會再呼叫 onDone。
 */
export const runSchedule = (request: ScheduleRequest, onDone: (result: ScheduleResult) => void): (() => void) => {
    const worker = new Worker(new URL("./schedule.worker.ts", import.meta.url), { type: "module" });
    const stop = () => {
        clearTimeout(timer);
        worker.terminate();
    };
    const fallBack = (error: unknown) => {
        console.error("背景排程失敗，改用貪婪配對：", error);
        stop();
        onDone(scheduleGreedy(request.interviewers, request.interviewees, request.groupRestrictions));
    };
    const timer = setTimeout(() => fallBack("逾時"), WORKER_TIMEOUT_MS);

    worker.onmessage = ({ data }: MessageEvent<ScheduleResult>) => {
        stop();
        onDone(data);
    };
    worker.onerror = (event) => fallBack(event.message);
    worker.postMessage(request);
    return stop;
};
