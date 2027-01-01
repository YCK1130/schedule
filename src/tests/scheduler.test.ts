import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Papa from "papaparse";
import type { GroupRestriction, Interviewee, Interviewer } from "../types";
import { scheduleInterviews } from "../utils/algos/schedule";
import { formatData } from "../utils/fileUtils";
import { checkConflict } from "../utils/schedulerUtils";

type Range = [min: number, max: number];

const person = (id: string, position: string, ...availability: string[]) => ({
    id,
    name: id,
    email: "",
    position,
    availability,
    origin_availability: [...availability],
    input_availability: [...availability],
});
const slot = (start: string, end: string) => `2027-07-01T${start}:00/2027-07-01T${end}:00`;
const TEN = slot("10:00", "11:00");

const check = (interviewers: Record<string, Range>, interviewees: Record<string, Range>) => {
    const toRestrictions = (ranges: Record<string, Range>): GroupRestriction[] =>
        Object.entries(ranges).map(([targetPosition, [minCount, maxCount]]) => ({ minCount, maxCount, targetPosition, groupName: "" }));
    return checkConflict({ interviewers: toRestrictions(interviewers), interviewees: toRestrictions(interviewees) });
};
const run = (
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    interviewerLimits: Record<string, Range> = { 所有: [1, 3] },
    intervieweeLimits: Record<string, Range> = { 所有: [1, 3] }
) => {
    const { conflict, results } = check(interviewerLimits, intervieweeLimits);
    assert.equal(conflict, false);
    return scheduleInterviews(interviewers, interviewees, results);
};
const ids = (people: { id: string }[]) => people.map((p) => p.id).sort();

test("不修改輸入，重複排程結果相同", () => {
    const interviewers = [person("a", "X", TEN, slot("11:00", "12:00"))];
    const interviewees = [person("p", "P", TEN), person("q", "Q", slot("11:00", "12:00"))];
    const before = structuredClone({ interviewers, interviewees });

    const first = run(interviewers, interviewees);
    assert.equal(first.interviews.length, 2);
    assert.deepEqual({ interviewers, interviewees }, before);
    assert.deepEqual(run(interviewers, interviewees), first);
});

test("未配對結果中的面試官只保留剩餘時段", () => {
    const { unmatched } = run([person("a", "X", TEN, slot("11:00", "12:00"))], [person("p", "P", TEN)]);
    assert.deepEqual(unmatched.interviewers[0].availability, [slot("11:00", "12:00")]);
});

test("15 分與 45 分開始的時段可以配對", () => {
    for (const s of [slot("10:15", "11:15"), slot("10:45", "11:45")]) {
        assert.equal(run([person("a", "X", s)], [person("p", "P", s)]).interviews.length, 1, s);
    }
});

test("只部分重疊的時段不會配對，連續時段則視為有空", () => {
    const halfPast = person("p", "P", slot("10:30", "11:30"));
    assert.equal(run([person("a", "X", TEN)], [halfPast]).interviews.length, 0);
    assert.equal(run([person("a", "X", TEN, slot("11:00", "12:00"))], [halfPast]).interviews.length, 1);
});

test("補滿面試官時不超過該職位上限", () => {
    const interviewers = [person("h1", "人資", TEN), person("h2", "人資", TEN), person("t", "技術", TEN)];
    const { interviews } = run(interviewers, [person("p", "P", TEN)], { 所有: [1, 3], 人資: [1, 1] });
    assert.deepEqual(ids(interviews[0].interviewers), ["h1", "t"]);
});

test("應試者職位限制只套用在該職位的場次", () => {
    const interviewees = ["p1", "p2", "p3"].map((id) => person(id, "P", TEN)).concat(["q1", "q2", "q3"].map((id) => person(id, "Q", TEN)));
    const interviewers = [person("a", "X", TEN), person("b", "X", TEN)];
    const { interviews } = run(interviewers, interviewees, { 所有: [1, 1] }, { 所有: [1, 3], P: [1, 2] });
    assert.deepEqual(
        interviews.map((i) => i.interviewees.map((p) => p.position)),
        [["P", "P"], ["Q", "Q", "Q"]]
    );
});

test("同一場只排相同職位", () => {
    const interviewees = [person("p", "P", TEN), person("q", "Q", TEN)];
    const { interviews } = run([person("a", "X", TEN), person("b", "X", TEN)], interviewees);
    assert.deepEqual(interviews.map((i) => i.interviewees.length), [1, 1]);
});

test("沒有可用時段的應試者會列入未配對名單", () => {
    const interviewees = [person("p", "P", TEN), person("none", "P"), person("bad", "P", "明天下午")];
    const { unmatched } = run([person("a", "X", TEN)], interviewees);
    assert.deepEqual(ids(unmatched.interviewees), ["bad", "none"]);
    assert.ok(unmatched.reasons.includes("應試者 none 沒有可用時段"));
});

test("偵測互相衝突的限制", () => {
    const all: Record<string, Range> = { 所有: [1, 3] };
    assert.equal(check(all, all).conflict, false);

    const minOverMax = check({ 所有: [3, 1] }, all);
    assert.equal(minOverMax.conflict, true);
    assert.match(minOverMax.reason, /面試官「所有」/);

    // 面試官各職位最小值總和超過總上限
    assert.equal(check({ 所有: [1, 2], 人資: [2, 2], 技術: [1, 1] }, all).conflict, true);
    // 應試者不同職位不會同場，因此分別檢查
    assert.equal(check(all, { 所有: [1, 2], P: [2, 2], Q: [1, 1] }).conflict, false);
    assert.equal(check(all, { 所有: [3, 3], P: [1, 2] }).conflict, true);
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

for (const suffix of ["", "_2-3hr"]) {
    test(`範例資料${suffix}：排程結果合法且可重現`, () => {
        const load = (type: string) => {
            const file = new URL(`../../public/samples/real/interview_schedule_${type}${suffix}.csv`, import.meta.url);
            return formatData(Papa.parse<Record<string, string>>(readFileSync(file, "utf8"), { header: true, skipEmptyLines: "greedy" }).data);
        };
        const interviewers = load("interviewers");
        const interviewees = load("interviewees");
        const result = run(interviewers, interviewees, { 所有: [1, 3] }, { 所有: [3, 3] });
        assert.ok(result.interviews.length > 0);

        const ranges = new Map([...interviewers, ...interviewees].map((p) => [p.id, rawRanges(p["可面試時間"])]));
        const busy = new Map<string, [number, number][]>();
        const seen = new Set<string>();
        for (const interview of result.interviews) {
            const start = new Date(interview.startTime).getTime();
            const end = new Date(interview.endTime).getTime();
            assert.equal(interview.interviewees.length, 3);
            assert.ok(interview.interviewers.length >= 1 && interview.interviewers.length <= 3);
            for (const p of [...interview.interviewers, ...interview.interviewees]) {
                assert.ok(ranges.get(p.id)!.some(([from, to]) => from <= start && end <= to), `${p.name} 在 ${interview.startTime} 沒空`);
                const taken = busy.get(p.id) ?? [];
                assert.ok(!taken.some(([from, to]) => from < end && start < to), `${p.name} 在 ${interview.startTime} 重複排場`);
                busy.set(p.id, [...taken, [start, end]]);
            }
            for (const p of interview.interviewees) {
                assert.ok(!seen.has(p.id), `${p.name} 被排了兩次`);
                seen.add(p.id);
            }
        }
        assert.equal(seen.size + result.unmatched.interviewees.length, interviewees.length);
        console.log(`${suffix || "1hr"}: ${result.interviews.length} 場 ${seen.size} 人`);
        assert.deepEqual(run(interviewers, interviewees, { 所有: [1, 3] }, { 所有: [3, 3] }), result);
    });
}
