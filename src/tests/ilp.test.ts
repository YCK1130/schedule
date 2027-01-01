import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import highsLoader from "highs";
import Papa from "papaparse";
import type { Interviewee, Interviewer } from "../types";
import { scheduleGreedy, scheduleInterviews } from "../utils/algos/schedule";
import { formatData } from "../utils/fileUtils";
import type { ScheduleResult } from "../utils/schedulerUtils";
import { check, person, slot, TEN, type Range } from "./helpers";

const highs = await highsLoader();
const solve = (
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    interviewerLimits: Record<string, Range> = { 所有: [1, 3] },
    intervieweeLimits: Record<string, Range> = { 所有: [1, 3] },
    timeLimitMs?: number
) => scheduleInterviews(interviewers, interviewees, check(interviewerLimits, intervieweeLimits).results, async () => highs, timeLimitMs);
const assignedCount = (result: ScheduleResult) => result.interviews.flatMap((i) => i.interviewees).length;

test("貪婪會漏排時，整數規劃能排入所有人", async () => {
    // P 先排會用掉唯一能面試 Q 的時段
    const nine = slot("09:00", "10:00");
    const interviewers = [person("a", "X", nine, TEN)];
    const interviewees = [person("p", "P", nine, TEN), person("q", "Q", nine)];
    const result = await solve(interviewers, interviewees);
    assert.equal(result.method, "optimal");
    assert.equal(assignedCount(result), 2);
});

test("人數相同時場次最少，並平均分配面試官", async () => {
    const times = ["09:00", "10:00", "11:00", "12:00"].map((t) => slot(t, `${+t.slice(0, 2) + 1}:00`));
    const interviewers = [person("a", "X", ...times), person("b", "X", ...times)];
    const two = await solve(interviewers, [person("p1", "P", ...times), person("p2", "P", ...times)]);
    assert.equal(two.interviews.length, 1);

    const eachOwnSlot = times.map((t, i) => person(`p${i}`, "P", t));
    const four = await solve(interviewers, eachOwnSlot, { 所有: [1, 1] });
    const loads = ["a", "b"].map((id) => four.interviews.filter((i) => i.interviewers.some((x) => x.id === id)).length);
    assert.deepEqual(loads, [2, 2]);
});

test("遵守面試官各職位的上下限", async () => {
    const interviewers = [person("h1", "人資", TEN), person("h2", "人資", TEN), person("t", "技術", TEN)];
    const { interviews } = await solve(interviewers, [person("p", "P", TEN)], { 所有: [1, 3], 人資: [1, 1], 技術: [1, 1] });
    assert.deepEqual(interviews[0].interviewers.map((i) => i.position).sort(), ["人資", "技術"]);
    assert.equal((await solve(interviewers, [person("p", "P", TEN)], { 所有: [1, 3], 技術: [2, 2] })).interviews.length, 0);
});

test("沒有人能排時回傳空結果", async () => {
    const result = await solve([person("a", "X", TEN)], [person("p", "P", slot("14:00", "15:00")), person("none", "P")]);
    assert.equal(result.interviews.length, 0);
    assert.equal(result.unmatched.interviewees.length, 2);
});

test("求解器失敗或沒有時間時改用貪婪配對", async () => {
    const people = [[person("a", "X", TEN)], [person("p", "P", TEN)]] as const;
    const noTime = await solve([...people[0]], [...people[1]], undefined, undefined, 0);
    const { results } = check({ 所有: [1, 3] }, { 所有: [1, 3] });
    const error = console.error;
    console.error = () => {};
    const broken = await scheduleInterviews([...people[0]], [...people[1]], results, async () => Promise.reject(new Error("載入失敗")));
    console.error = error;
    for (const result of [noTime, broken]) {
        assert.equal(result.method, "greedy");
        assert.equal(assignedCount(result), 1);
    }
});

// 固定種子的亂數，讓失敗可以重現
const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};

// 窮舉所有分配方式，回傳 [最多人數, 該人數下的最少場次]。刻意不共用正式程式的邏輯
const bruteForce = (interviewers: Interviewer[], interviewees: Interviewee[], r: Range, e: Range): [number, number] => {
    const slots = [...new Set([...interviewers, ...interviewees].flatMap((p) => p.availability))];
    const overlap = (a: string, b: string) => a.split("/")[0] < b.split("/")[1] && b.split("/")[0] < a.split("/")[1];
    let best: [number, number] = [0, 0];

    // 每場剛好選 min 位面試官即可判斷可行性
    const canStaff = (sessions: string[], taken: [string, string][]): boolean => {
        if (sessions.length === 0) return true;
        const [current, ...rest] = sessions;
        const free = interviewers.filter((i) => i.availability.includes(current) && !taken.some(([id, s]) => id === i.id && overlap(s, current)));
        const choose = (from: number, picked: string[]): boolean =>
            picked.length === r[0]
                ? canStaff(rest, [...taken, ...picked.map((id): [string, string] => [id, current])])
                : free.some((i, index) => index >= from && choose(index + 1, [...picked, i.id]));
        return choose(0, []);
    };
    const assign = (index: number, groups: Map<string, number>) => {
        if (index < interviewees.length) {
            assign(index + 1, groups);
            for (const s of slots.filter((t) => interviewees[index].availability.includes(t))) {
                const key = `${s}|${interviewees[index].position}`;
                if ((groups.get(key) ?? 0) < e[1]) assign(index + 1, new Map(groups).set(key, (groups.get(key) ?? 0) + 1));
            }
            return;
        }
        const sizes = [...groups.values()];
        const people = sizes.reduce((a, b) => a + b, 0);
        if (sizes.some((n) => n < e[0])) return;
        if (people < best[0] || (people === best[0] && sizes.length >= best[1])) return;
        if (canStaff([...groups.keys()].map((key) => key.split("|")[0]), [])) best = [people, sizes.length];
    };
    assign(0, new Map());
    return best;
};

test("隨機小題目與窮舉的最佳解一致", async () => {
    const next = random(7);
    // 各時段彼此不相鄰（避免合併），但半點的時段會與整點的重疊
    const starts = [slot("09:00", "10:00"), slot("09:30", "10:30"), slot("12:00", "13:00"), slot("15:00", "16:00")];
    const pickSlots = () => {
        const picked = starts.filter(() => next() < 0.5);
        // 同時選到重疊的兩段會合併成連續時間，與窮舉的假設一致（兩段都有空）
        return picked.length > 0 ? picked : [starts[2]];
    };
    let improved = 0;
    for (let round = 0; round < 150; round++) {
        const interviewers = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, i) => person(`r${i}`, "X", ...pickSlots()));
        const interviewees = Array.from({ length: 1 + Math.floor(next() * 5) }, (_, i) => person(`e${i}`, next() < 0.5 ? "P" : "Q", ...pickSlots()));
        const r: Range = next() < 0.3 ? [2, 3] : [1, 3];
        const e: Range = next() < 0.3 ? [2, 2] : [1, 2];
        const result = await solve(interviewers, interviewees, { 所有: r }, { 所有: e });
        assert.equal(result.method, "optimal");
        assert.deepEqual([assignedCount(result), result.interviews.length], bruteForce(interviewers, interviewees, r, e), `第 ${round} 題`);
        if (assignedCount(result) > assignedCount(scheduleGreedy(interviewers, interviewees, check({ 所有: r }, { 所有: e }).results))) improved++;
    }
    assert.ok(improved > 0, "題目應包含貪婪排不好的情況");
});

// 直接從原始文字算出真正有空的範圍，不經過 formatTimeSlots，避免解析錯誤互相掩蓋
const rawRanges = (raw: string): [number, number][] =>
    raw.split(",").map((text) => {
        const m = text.trim().match(/^(\d+)\/(\d+) (\d+):(\d+) - (?:(\d+)\/(\d+) )?(\d+):(\d+)$/);
        assert.ok(m, `測試無法解析: ${text}`);
        const year = new Date().getFullYear();
        return [
            new Date(year, +m[1] - 1, +m[2], +m[3], +m[4]).getTime(),
            new Date(year, +(m[5] ?? m[1]) - 1, +(m[6] ?? m[2]), +m[7], +m[8]).getTime(),
        ];
    });

const load = (type: string, suffix: string) => {
    const file = new URL(`../../public/samples/real/interview_schedule_${type}${suffix}.csv`, import.meta.url);
    return formatData<Interviewee & { 可面試時間: string }>(Papa.parse<Record<string, string>>(readFileSync(file, "utf8"), { header: true, skipEmptyLines: "greedy" }).data);
};

for (const suffix of ["", "_2-3hr"]) {
    for (const size of [[3, 3], [1, 3]] as Range[]) {
        test(`範例資料${suffix} 每場 ${size.join("-")} 人：結果合法且不輸貪婪`, async () => {
            const interviewers = load("interviewers", suffix);
            const interviewees = load("interviewees", suffix);
            const ranges = new Map([...interviewers, ...interviewees].map((p) => [p.id, rawRanges(p["可面試時間"])]));
            const { results } = check({ 所有: [1, 3] }, { 所有: size });

            const greedy = scheduleGreedy(interviewers, interviewees, results);
            const started = performance.now();
            const solved = await solve(interviewers, interviewees, { 所有: [1, 3] }, { 所有: size });
            const seconds = ((performance.now() - started) / 1000).toFixed(2);

            for (const result of [greedy, solved]) {
                const busy = new Map<string, [number, number][]>();
                for (const interview of result.interviews) {
                    const start = new Date(interview.startTime).getTime();
                    const end = new Date(interview.endTime).getTime();
                    assert.ok(interview.interviewees.length >= size[0] && interview.interviewees.length <= size[1]);
                    assert.ok(interview.interviewers.length >= 1 && interview.interviewers.length <= 3);
                    assert.equal(new Set(interview.interviewees.map((i) => i.position)).size, 1, "同一場職位需相同");
                    for (const p of [...interview.interviewers, ...interview.interviewees]) {
                        assert.ok(ranges.get(p.id)!.some(([from, to]) => from <= start && end <= to), `${p.name} 在 ${interview.startTime} 沒空`);
                        const taken = busy.get(p.id) ?? [];
                        assert.ok(!taken.some(([from, to]) => from < end && start < to), `${p.name} 在 ${interview.startTime} 重複排場`);
                        busy.set(p.id, [...taken, [start, end]]);
                    }
                }
                const ids = result.interviews.flatMap((i) => i.interviewees.map((p) => p.id));
                assert.equal(new Set(ids).size, ids.length, "應試者不能排兩次");
                assert.equal(ids.length + result.unmatched.interviewees.length, interviewees.length);
            }
            assert.equal(solved.method, "optimal");
            assert.ok(assignedCount(solved) >= assignedCount(greedy));

            const loads = (result: ScheduleResult) =>
                interviewers.map((p) => result.interviews.filter((i) => i.interviewers.some((x) => x.id === p.id)).length).sort((a, b) => b - a);
            console.log(
                `${suffix || "1hr"} ${size}: 貪婪 ${assignedCount(greedy)} 人/${greedy.interviews.length} 場，` +
                    `整數規劃 ${assignedCount(solved)} 人/${solved.interviews.length} 場 (${seconds}s)；面試官場次 ${loads(solved)}`
            );
        });
    }
}
