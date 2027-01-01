import type { GroupRestriction } from "../types";
import { checkConflict } from "../utils/schedulerUtils";

export type Range = [min: number, max: number];

export const person = (id: string, position: string, ...availability: string[]) => ({
    id,
    name: id,
    email: "",
    position,
    availability,
    origin_availability: [...availability],
    input_availability: [...availability],
});
export const slot = (start: string, end: string) => `2027-07-01T${start}:00/2027-07-01T${end}:00`;
export const TEN = slot("10:00", "11:00");

export const check = (interviewers: Record<string, Range>, interviewees: Record<string, Range>) => {
    const toRestrictions = (ranges: Record<string, Range>): GroupRestriction[] =>
        Object.entries(ranges).map(([targetPosition, [minCount, maxCount]]) => ({ minCount, maxCount, targetPosition, groupName: "" }));
    return checkConflict({ interviewers: toRestrictions(interviewers), interviewees: toRestrictions(interviewees) });
};
