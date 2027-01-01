import highsLoader from "highs";
import wasmUrl from "highs/runtime?url";
import type { ScheduleRequest } from "./runSchedule";
import { scheduleInterviews } from "./schedule";

self.onmessage = async ({ data }: MessageEvent<ScheduleRequest>) => {
    const { interviewers, interviewees, groupRestrictions } = data;
    self.postMessage(await scheduleInterviews(interviewers, interviewees, groupRestrictions, () => highsLoader({ locateFile: () => wasmUrl })));
};
