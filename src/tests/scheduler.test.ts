import assert from "node:assert/strict";
import { test } from "node:test";
import type { Interviewee, Interviewer } from "../types";
import { scheduleGreedy } from "../utils/algos/schedule";
import { check, person, slot, TEN, type Range } from "./helpers";

const run = (
    interviewers: Interviewer[],
    interviewees: Interviewee[],
    interviewerLimits: Record<string, Range> = { 所有: [1, 3] },
    intervieweeLimits: Record<string, Range> = { 所有: [1, 3] }
) => {
    const { conflict, results } = check(interviewerLimits, intervieweeLimits);
    assert.equal(conflict, false);
    return scheduleGreedy(interviewers, interviewees, results);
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
