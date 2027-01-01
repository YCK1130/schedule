import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTimeSlots } from "../utils/timeUtils";

const year = new Date().getFullYear();
// 將結果縮寫成 "M-D HH:mm-HH:mm"，方便比對
const short = (input: string) =>
    formatTimeSlots(input).map((slot) => {
        const [start, end] = slot.split("/");
        assert.ok(start.startsWith(`${year}-`), `年份應為今年: ${slot}`);
        return `${start.slice(5, 10)} ${start.slice(11, 16)}-${end.slice(11, 16)}`;
    });

test("結束時間帶日期時不會被當成跨夜", () => {
    assert.deepEqual(short("7/12 11:00 - 7/12 13:00"), ["07-12 11:00-12:00", "07-12 12:00-13:00"]);
    assert.deepEqual(short("7/12 (六) 11:00 - 7/12 (六) 13:00"), ["07-12 11:00-12:00", "07-12 12:00-13:00"]);
});

test("結束日期為隔天", () => {
    assert.deepEqual(short("7/12 22:00 - 7/13 00:00"), ["07-12 22:00-23:00", "07-12 23:00-00:00"]);
});

test("跨年", () => {
    assert.deepEqual(formatTimeSlots("12/31 23:00 - 1/1 01:00"), [
        `${year}-12-31T23:00:00/${year + 1}-01-01T00:00:00`,
        `${year + 1}-01-01T00:00:00/${year + 1}-01-01T01:00:00`,
    ]);
});

test("非整點開始時往後取整，不會早於可用時間", () => {
    assert.deepEqual(short("7/12 11:30 - 14:00"), ["07-12 12:00-13:00", "07-12 13:00-14:00"]);
    assert.deepEqual(short("7/9 06:30 - 7/9 09:30"), ["07-09 07:00-08:00", "07-09 08:00-09:00"]);
});

test("剛好一小時或容不下整點時段時，保留實際開始時間", () => {
    assert.deepEqual(short("7/12 10:15 - 11:15"), ["07-12 10:15-11:15"]);
    assert.deepEqual(short("7/12 10:30 - 11:45"), ["07-12 10:30-11:30"]);
});

test("支援的各種寫法", () => {
    const expected = ["03-14 12:00-13:00", "03-14 13:00-14:00"];
    for (const input of [
        "3/14 12:00 - 14:00",
        "3/14 12:00~14:00",
        "  3/14   (一)    12:00  ~  14:00  ",
        "3/14 （一） 12:00～14:00",
        "3/14 (Mon) 12:00-14:00",
        "３/１４　(一)　１２:００～１４:００",
        "3/14 一 12:00-14:00",
    ]) {
        assert.deepEqual(short(input), expected, input);
    }
});

test("跨越午夜", () => {
    assert.deepEqual(short("3/14 22:00-01:00"), ["03-14 22:00-23:00", "03-14 23:00-00:00", "03-15 00:00-01:00"]);
});

test("標準格式與多個時段", () => {
    assert.deepEqual(formatTimeSlots("2025-05-20T14:00:00/2025-05-20T15:00:00"), ["2025-05-20T14:00:00/2025-05-20T15:00:00"]);
    assert.deepEqual(short("5/20 14:00 - 15:00, 5/21 16:00 - 17:00"), ["05-20 14:00-15:00", "05-21 16:00-17:00"]);
});

test("空字串與不合理的時段", () => {
    assert.deepEqual(formatTimeSlots(""), []);
    assert.deepEqual(formatTimeSlots("7/13 11:00 - 7/12 13:00"), []);
    assert.deepEqual(formatTimeSlots("7/12 11:00 - abc"), []);
});
