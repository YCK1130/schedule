import type { Highs } from "highs";
import type { Interviewee, Interviewer, ScheduledInterview } from "../../types";
import { getGroupLimits } from "../schedulerUtils";
import { buildResult, getCandidates, getPositionPools, toParticipant } from "./candidates";

type Term = [coefficient: number, variable: string];
interface Row {
    terms: Term[];
    op: "<=" | ">=" | "=";
    rhs: number;
}
type Solution = { value: (variable: string) => number; optimal: boolean };

// 可能開的一場面試：某個時段 × 某個職位
interface Session {
    slot: number;
    limits: { min: number; max: number };
    open: string;
    interviewees: { person: Interviewee; variable: string }[];
    interviewers: { person: Interviewer; variable: string }[];
}

const sum = (variables: string[], coefficient = 1): Term[] => variables.map((variable) => [coefficient, variable]);
const formatTerms = (terms: Term[]) => terms.map(([c, v]) => `${c < 0 ? "-" : "+"} ${Math.abs(c)} ${v}`).join("\n ");

const solve = (highs: Highs, sense: "Maximize" | "Minimize", objective: Term[], rows: Row[], binaries: string[], deadline: number): Solution | null => {
    const timeLimit = (deadline - performance.now()) / 1000;
    if (timeLimit <= 0) return null;

    const model = [
        sense,
        ` obj: ${formatTerms(objective)}`,
        "Subject To",
        ...rows.map(({ terms, op, rhs }, index) => ` c${index}: ${formatTerms(terms)} ${op} ${rhs}`),
        "Binary",
        ...binaries.map((variable) => ` ${variable}`),
        "End",
    ].join("\n");
    const result = highs.solve(model, { time_limit: timeLimit, output_flag: false, mip_rel_gap: 0 });

    // 逾時的結果不一定可行，因此一律自行驗證所有限制式
    const columns = result.Columns as Record<string, { Primal?: number } | undefined>;
    const value = (variable: string) => Math.round(columns[variable]?.Primal ?? 0);
    const feasible = rows.every(({ terms, op, rhs }) => {
        const total = terms.reduce((acc, [c, v]) => acc + c * value(v), 0);
        return op === "<=" ? total <= rhs : op === ">=" ? total >= rhs : total === rhs;
    });
    return feasible ? { value, optimal: result.Status === "Optimal" } : null;
};

/**
 * 整數規劃排程，依序最佳化：
 * 1. 排入的應試者最多
 * 2. 場次最少
 * 3. 場次固定後，面試官盡量補滿，且每人場次平均
 *
 * 時間內找不到可行解時回傳 null。optimal 代表前兩項已證明為最佳。
 */
export const ilpMatching = (
    highs: Highs,
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    groupRestrictions: Map<string, { min: number; max: number }>,
    timeLimitMs: number
) => {
    // 各階段的截止時間，避免前一階段用光所有時間
    const startedAt = performance.now();
    const deadlines = [0.6, 0.9, 1].map((ratio) => startedAt + timeLimitMs * ratio);
    const { validInterviewees, slots } = getCandidates(interviewers, interviewees);
    const limits = getGroupLimits(groupRestrictions, "interviewers");
    const interviewerIndex = new Map(interviewers.map((person, index) => [person, index]));
    const intervieweeIndex = new Map(interviewees.map((person, index) => [person, index]));

    const sessions: Session[] = [];
    getPositionPools(validInterviewees, groupRestrictions).forEach((pool, p) => {
        slots.forEach((slot, s) => {
            const key = `${s}_${p}`;
            const candidates = slot.interviewees.filter((i) => pool.ids.has(i.id));
            const enoughInterviewers =
                slot.interviewers.length >= limits.total.min &&
                [...limits.byPosition].every(([position, { min }]) => slot.interviewers.filter((i) => i.position === position).length >= min);
            if (candidates.length < pool.limits.min || !enoughInterviewers) return;
            sessions.push({
                slot: s,
                limits: pool.limits,
                open: `y${key}`,
                interviewees: candidates.map((person) => ({ person, variable: `x${intervieweeIndex.get(person)}_${key}` })),
                interviewers: slot.interviewers.map((person) => ({ person, variable: `z${interviewerIndex.get(person)}_${key}` })),
            });
        });
    });
    if (sessions.length === 0) return { ...buildResult(interviewers, interviewees, []), optimal: true };

    // 人數需在 [min, max] 之間；沒開的場次人數為 0
    const rangeRows = (variables: string[], { min, max }: { min: number; max: number }, open: string): Row[] => [
        { terms: [...sum(variables), [-min, open]], op: ">=", rhs: 0 },
        { terms: [...sum(variables), [-Math.min(max, variables.length), open]], op: "<=", rhs: 0 },
    ];
    const interviewerRows = (session: Session): Row[] => [
        ...rangeRows(
            session.interviewers.map((i) => i.variable),
            limits.total,
            session.open
        ),
        ...[...limits.byPosition].flatMap(([position, range]) => {
            const variables = session.interviewers.filter((i) => i.person.position === position).map((i) => i.variable);
            return variables.length > 0 ? rangeRows(variables, range, session.open) : [];
        }),
    ];
    // 同一位面試官在任何時間點最多參與一場。任一組重疊的時段必定都涵蓋其中最晚的開始時間，因此只需檢查各時段的開始時間
    const conflictRows = (targets: Session[]): Row[] => {
        const byInterviewer = new Map<Interviewer, { slot: number; variable: string }[]>();
        targets.forEach((session) =>
            session.interviewers.forEach(({ person, variable }) =>
                byInterviewer.set(person, [...(byInterviewer.get(person) ?? []), { slot: session.slot, variable }])
            )
        );
        return [...byInterviewer.values()].flatMap((entries) =>
            [...new Set(entries.map((entry) => slots[entry.slot].start))]
                .map((time) => entries.filter(({ slot }) => slots[slot].start <= time && time < slots[slot].end))
                .filter((active) => active.length > 1)
                .map((active): Row => ({ terms: sum(active.map((entry) => entry.variable)), op: "<=", rhs: 1 }))
        );
    };

    const byInterviewee = new Map<Interviewee, string[]>();
    sessions.forEach((session) =>
        session.interviewees.forEach(({ person, variable }) => byInterviewee.set(person, [...(byInterviewee.get(person) ?? []), variable]))
    );
    const rows: Row[] = [
        ...sessions.flatMap((session) => [
            ...rangeRows(
                session.interviewees.map((i) => i.variable),
                session.limits,
                session.open
            ),
            ...interviewerRows(session),
            // 個別連結雖然多餘，但能大幅縮小求解範圍
            ...[...session.interviewees, ...session.interviewers].map(
                ({ variable }): Row => ({ terms: [[1, variable], [-1, session.open]], op: "<=", rhs: 0 })
            ),
        ]),
        ...[...byInterviewee.values()].filter((v) => v.length > 1).map((v): Row => ({ terms: sum(v), op: "<=", rhs: 1 })),
        ...conflictRows(sessions),
    ];
    const opens = sessions.map((session) => session.open);
    const attendees = [...byInterviewee.values()].flat();
    const binaries = [...opens, ...attendees, ...sessions.flatMap((session) => session.interviewers.map((i) => i.variable))];

    // 1. 排入的應試者最多
    const mostPeople = solve(highs, "Maximize", sum(attendees), rows, binaries, deadlines[0]);
    if (!mostPeople) return null;
    const assigned = attendees.reduce((total, variable) => total + mostPeople.value(variable), 0);

    // 2. 人數不減少的前提下，場次最少
    const fewestSessions = solve(
        highs,
        "Minimize",
        sum(opens),
        [...rows, { terms: sum(attendees), op: ">=", rhs: assigned }],
        binaries,
        deadlines[1]
    );
    const chosen = fewestSessions ?? mostPeople;
    const held = sessions.filter((session) => chosen.value(session.open) === 1);

    // 3. 場次與應試者固定，重新分配面試官。第 n 場的價值隨 n 遞減，所以會優先平均分配
    const loads = new Map<Interviewer, string[]>();
    held.forEach((session) => session.interviewers.forEach(({ person, variable }) => loads.set(person, [...(loads.get(person) ?? []), variable])));
    const fillWeight = loads.size * held.length + 1; // 大於平均分配能帶來的任何差異，確保先補滿
    const balanceObjective: Term[] = [];
    const balanceRows: Row[] = held.flatMap((session) => interviewerRows(session));
    loads.forEach((variables, person) => {
        const units = variables.map((_, n) => `u${interviewerIndex.get(person)}_${n}`);
        units.forEach((unit, n) => balanceObjective.push([fillWeight * held.length - n, unit]));
        balanceRows.push({ terms: [...sum(variables), ...sum(units, -1)], op: "=", rhs: 0 });
    });
    const balanced =
        held.length > 0
            ? solve(
                  highs,
                  "Maximize",
                  balanceObjective,
                  [...balanceRows, ...conflictRows(held), ...held.map((session): Row => ({ terms: [[1, session.open]], op: "=", rhs: 1 }))],
                  [...held.map((session) => session.open), ...[...loads.values()].flat(), ...balanceObjective.map(([, unit]) => unit)],
                  deadlines[2]
              )
            : null;
    const interviewerSolution = balanced ?? chosen;

    const interviews = held
        .sort((a, b) => slots[a.slot].start - slots[b.slot].start)
        .map((session): ScheduledInterview => {
            const [startTime, endTime] = slots[session.slot].timeSlot.split("/");
            return {
                interviewers: session.interviewers.filter((i) => interviewerSolution.value(i.variable) === 1).map((i) => toParticipant(i.person)),
                interviewees: session.interviewees.filter((i) => chosen.value(i.variable) === 1).map((i) => toParticipant(i.person)),
                startTime,
                endTime,
            };
        });

    return { ...buildResult(interviewers, interviewees, interviews), optimal: mostPeople.optimal && !!fewestSessions?.optimal };
};
