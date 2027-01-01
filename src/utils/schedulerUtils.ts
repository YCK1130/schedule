import type { GroupRestriction, GroupType, Interviewee, Interviewer, ScheduledInterview } from "../types";

// optimal: 已證明最佳；timeLimit: 時間內找到的最好結果；greedy: 貪婪配對
export type ScheduleMethod = "optimal" | "timeLimit" | "greedy";

export interface ScheduleResult {
    method: ScheduleMethod;
    interviews: ScheduledInterview[];
    unmatched: {
        interviewers: Interviewer[];
        interviewees: Interviewee[];
        reasons: string[];
    };
}
const MAX_NUMBER = 1000000;
/**
 * 取得特定群組的範圍限制
 * 從多個限制條件中找出適合特定職位的條件
 */
export const getRestrictionRange = (restrictions: GroupRestriction[], position: string = "所有"): { min: number; max: number; conflict: boolean } => {
    // 尋找匹配職位的限制條件
    const matchedRestrictions = restrictions.filter((r) => r.targetPosition === position);
    let min = 1;
    let max = MAX_NUMBER;
    if (matchedRestrictions.length === 0) {
        // 如果沒有匹配的條件，使用預設值
        return { min, max, conflict: false };
    }

    matchedRestrictions.forEach((restriction) => {
        const minValue = restriction.minCount;
        const maxValue = restriction.maxCount;

        min = Math.max(min, minValue);
        max = Math.min(max, maxValue);
    });

    return { min, max, conflict: max < min };
};

// 取兩個範圍的交集
export const intersectRange = (a: { min: number; max: number }, b: { min: number; max: number } = a) => ({
    min: Math.max(a.min, b.min),
    max: Math.min(a.max, b.max),
});

export const checkConflict = (restrictions: {
    [key: string]: GroupRestriction[];
}): { valid: boolean; reason: string; conflict: boolean; results: Map<string, { min: number; max: number }> } => {
    const results = new Map<string, { min: number; max: number }>();
    const reasons: string[] = [];
    for (const group in restrictions) {
        const label = group === "interviewers" ? "面試官" : "應試者";
        const positions = new Set(restrictions[group].map((r) => r.targetPosition));
        let positionMinSum = 0;
        for (const position of positions) {
            const { min, max, conflict } = getRestrictionRange(restrictions[group], position);
            if (conflict) {
                reasons.push(`${label}「${position}」的最小值 ${min} 大於最大值 ${max}`);
            }
            if (position !== "所有") positionMinSum += min;
            results.set(`${group}:${position}`, { min, max });
        }
        const total = results.get(`${group}:所有`) ?? { min: 1, max: MAX_NUMBER };
        const totalMax = total.max;
        if (group === "interviewees") {
            // 應試者同一場職位相同，因此各職位的限制分別與「所有」比對
            for (const position of positions) {
                const range = results.get(`${group}:${position}`)!;
                const { min, max } = intersectRange(total, range);
                if (position !== "所有" && min > max && range.min <= range.max && total.min <= total.max) {
                    reasons.push(`${label}「${position}」的限制與「所有」的限制無法同時成立`);
                }
            }
        } else if (positionMinSum > totalMax) {
            reasons.push(`${label}各職位最小值總和 ${positionMinSum} 大於「所有」的最大值 ${totalMax}`);
        }
    }
    if (reasons.length === 0) return { valid: true, reason: "無衝突", conflict: false, results };
    return { valid: false, reason: reasons.join("; "), conflict: true, results: new Map() };
};

export interface GroupLimits {
    total: { min: number; max: number };
    byPosition: Map<string, { min: number; max: number }>;
}

/**
 * 從限制條件中取出單一群組的總數限制與各職位限制
 */
export const getGroupLimits = (restrictions: Map<string, { min: number; max: number }>, group: GroupType): GroupLimits => {
    const limits: GroupLimits = { total: { min: 1, max: MAX_NUMBER }, byPosition: new Map() };
    restrictions.forEach((range, key) => {
        if (!key.startsWith(`${group}:`)) return;
        const position = key.slice(group.length + 1);
        if (position === "所有") limits.total = range;
        else limits.byPosition.set(position, range);
    });
    return limits;
};

/**
 * 依候選人順序挑人，直到總人數（含 existing）達到 target，且不超過各職位上限。只回傳新挑選的人。
 */
export const pickParticipants = <T extends { id: string; position?: string }>(
    candidates: T[],
    limits: GroupLimits,
    target: number,
    existing: { id: string; position?: string }[] = []
): T[] => {
    const counts = new Map<string, number>();
    const count = (position?: string) => counts.set(`${position}`, (counts.get(`${position}`) || 0) + 1);
    existing.forEach((person) => count(person.position));

    const picked: T[] = [];
    for (const person of candidates) {
        if (existing.length + picked.length >= target) break;
        const max = limits.byPosition.get(`${person.position}`)?.max ?? MAX_NUMBER;
        if ((counts.get(`${person.position}`) || 0) >= max) continue;
        picked.push(person);
        count(person.position);
    }
    return picked;
};

/**
 * 檢查候選人能否組成一場面試，並挑出人選。候選人的順序即優先順序。
 * 面試官只挑到最小值（之後再補滿），應試者則盡量挑到最大值。
 */
export const checkRestrictions = (
    restrictions: Map<string, { min: number; max: number }>,
    interviewers: Interviewer[],
    interviewees: Interviewee[]
): { valid: boolean; reason: string; interviewers: Interviewer[]; interviewees: Interviewee[] } => {
    const select = <T extends Interviewer | Interviewee>(group: GroupType, candidates: T[]): { picked: T[]; reason: string } => {
        const label = group === "interviewers" ? "面試官" : "應試者";
        const limits = getGroupLimits(restrictions, group);

        // 先滿足各職位的最小值
        const required: T[] = [];
        for (const [position, { min }] of limits.byPosition) {
            const matched = candidates.filter((person) => person.position === position).slice(0, min);
            if (matched.length < min) {
                return { picked: [], reason: `${label} ${position} 數量不合, ${matched.length} < ${min}` };
            }
            required.push(...matched);
        }
        if (required.length > limits.total.max) {
            return { picked: [], reason: `${label} 所有 數量不合, ${required.length} > ${limits.total.max}` };
        }

        const target = group === "interviewers" ? limits.total.min : limits.total.max;
        const rest = candidates.filter((person) => !required.includes(person));
        const picked = [...required, ...pickParticipants(rest, limits, target, required)];
        if (picked.length < limits.total.min) {
            return { picked: [], reason: `${label} 所有 數量不合, ${picked.length} < ${limits.total.min}` };
        }
        return { picked, reason: "" };
    };

    const interviewerResult = select("interviewers", interviewers);
    const intervieweeResult = select("interviewees", interviewees);
    const reason = interviewerResult.reason || intervieweeResult.reason;
    if (reason) return { valid: false, reason, interviewers: [], interviewees: [] };
    return { valid: true, reason: "", interviewers: interviewerResult.picked, interviewees: intervieweeResult.picked };
};

export const parseTimeSlot = (slot: string) => {
    const [start, end] = slot.split("/");
    return { start: new Date(start), end: new Date(end) };
};

// 檢查時段是否重疊
export const isOverlapping = (slot1: string, slot2: string) => {
    const time1 = parseTimeSlot(slot1);
    const time2 = parseTimeSlot(slot2);
    return time1.start < time2.end && time2.start < time1.end;
};

// 獲取所有可能的時間段
export const getAllTimeSlots = (interviewers: Interviewer[], interviewees: Interviewee[]) => {
    const allSlots = new Set<string>();
    // 收集所有面試官和應試者的時間段
    interviewers.forEach((interviewer) => {
        // 確保 availability 是陣列
        const availabilityArray = interviewer.availability;
        if (!Array.isArray(availabilityArray)) {
            console.warn(`面試官 ${interviewer.name} 的可用時段不是有效的陣列`, interviewer.availability);
            return false;
        }

        availabilityArray.forEach((slot) => {
            if (typeof slot === "string" && slot.includes("/")) {
                allSlots.add(slot.trim());
            }
        });
    });

    interviewees.forEach((interviewee) => {
        // 確保 availability 是陣列
        const availabilityArray = interviewee.availability;

        if (!Array.isArray(availabilityArray)) {
            console.warn(`應試者 ${interviewee.name} 的可用時段不是有效的陣列`, interviewee.availability);
            return false;
        }
        availabilityArray.forEach((slot) => {
            if (typeof slot === "string" && slot.includes("/")) {
                allSlots.add(slot.trim());
            }
        });
    });

    return Array.from(allSlots);
};

/**
 * Parse raw CSV data into typed objects
 */
export function parseInterviewers(data: Record<string, unknown>[]): Interviewer[] {
    return data.map((row) => ({
        id: row.id?.toString() || String(Math.random()).slice(2, 10),
        name: row.name as string,
        email: row.email as string,
        availability: parseAvailability(row.availability as string | string[]), // 直接返回陣列
        origin_availability: parseAvailability(row.availability as string | string[]), // 直接返回陣列
        input_availability: parseAvailability(row.availability as string | string[]), // 直接返回陣列
        specialization: row.specialization as string | undefined,
    }));
}

export function parseInterviewees(data: Record<string, unknown>[]): Interviewee[] {
    return data.map((row) => ({
        id: row.id?.toString() || String(Math.random()).slice(2, 10),
        name: row.name as string,
        email: row.email as string,
        position: (row.position || row.positionApplied) as string,
        positionApplied: (row.positionApplied || row.position) as string,
        availability: parseAvailability(row.availability as string | string[]), // 直接返回陣列
        origin_availability: parseAvailability(row.availability as string | string[]), // 直接返回陣列
        input_availability: parseAvailability(row.availability as string | string[]), // 直接返回陣列
    }));
}

/**
 * Helper to parse availability from CSV format to array
 * Expects format like "2025-05-10T09:00/2025-05-10T10:00,2025-05-10T14:00/2025-05-10T15:00"
 */
function parseAvailability(availabilityStr: string | string[]): string[] {
    if (!availabilityStr) return [];

    // 處理 CSV 中的多個時間區段
    if (typeof availabilityStr === "string") {
        return availabilityStr
            .split(",")
            .map((slot) => slot.trim())
            .filter((slot) => slot.includes("/")); // 確保時間格式正確
    }

    // 如果已經是陣列格式，確保每個元素都是字串
    if (Array.isArray(availabilityStr)) {
        return availabilityStr
            .filter((slot): slot is string => typeof slot === "string")
            .map((slot) => slot.trim())
            .filter((slot) => slot.includes("/"));
    }

    return [];
}
