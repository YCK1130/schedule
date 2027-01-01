import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import type { GroupRestriction, Interviewee, Interviewer, ScheduledInterview, UnmatchedResult } from "../types";
import { runSchedule } from "../utils/algos/runSchedule";
import { checkConflict } from "../utils/schedulerUtils";
import { useDataSave } from "./DataContext";

interface SchedulingContextType {
    groupRestrictions: {
        [key: string]: GroupRestriction[];
    };
    addRestriction: (groupId: string) => void;
    removeRestriction: (groupId: string, index: number) => void;
    updateGroupRestriction: (groupId: string, restrictionIndex: number, restriction: Partial<GroupRestriction>) => void;
    generateSchedule: () => void;
}

const SchedulingContext = createContext<SchedulingContextType | null>(null);

export const useScheduling = () => {
    const context = useContext(SchedulingContext);
    if (!context) {
        throw new Error("useScheduling must be used within a SchedulingProvider");
    }
    return context;
};

export const SchedulingProvider: React.FC<{
    children: React.ReactNode;
    interviewers: Interviewer[];
    interviewees: Interviewee[];
    setScheduledInterviews: React.Dispatch<React.SetStateAction<ScheduledInterview[]>>;
    setUnmatchedResults: React.Dispatch<React.SetStateAction<UnmatchedResult | null>>;
    setLoading: React.Dispatch<React.SetStateAction<boolean>>;
}> = ({ children, interviewers, interviewees, setScheduledInterviews, setUnmatchedResults, setLoading }) => {
    const { setViewMode, setScheduleMethod } = useDataSave();

    // 資料更換或元件卸載時，取消進行中的排程，避免舊結果覆蓋新資料
    const cancelRef = useRef<() => void>(() => {});
    useEffect(() => () => cancelRef.current(), [interviewers, interviewees]);

    // 使用一個新的狀態來儲存多個限制條件
    const [groupRestrictions, setGroupRestrictions] = useState<{
        [key: string]: GroupRestriction[];
    }>({
        interviewers: [
            {
                minCount: 1,
                maxCount: 3,
                targetPosition: "所有",
                groupName: "Interviewers",
            },
        ],
        interviewees: [
            {
                minCount: 3,
                maxCount: 3,
                targetPosition: "所有",
                groupName: "Interviewees",
            },
        ],
    });

    const generateSchedule = () => {
        const checkResult = checkConflict(groupRestrictions);
        if (checkResult.conflict) {
            alert(`限制條件衝突，無法排程：${checkResult.reason}`);
            return;
        }

        console.debug("開始排程...");
        setLoading(true);
        setViewMode("scheduled")
        cancelRef.current();
        cancelRef.current = runSchedule({ interviewers, interviewees, groupRestrictions: checkResult.results }, (result) => {
            console.debug("排程結果：", result);
            setScheduledInterviews(result.interviews);
            setUnmatchedResults(result.unmatched);
            setScheduleMethod(result.method);
            setLoading(false);
        });
    };

    const updateGroupRestriction = (groupId: string, restrictionIndex: number, restriction: Partial<GroupRestriction>) => {
        setGroupRestrictions((prev) => {
            const updatedRestrictions = prev[groupId].map((r, i) => {
                if (i === restrictionIndex) {
                    const updatedRestriction = { ...r };

                    // 處理 minCount 和 maxCount 的 null 值
                    // 當暫時為 null 時，保留原值；若有明確的新值則更新
                    Object.keys(restriction).forEach((key) => {
                        const typedKey = key as keyof GroupRestriction;
                        if (
                            (typedKey === "minCount" || typedKey === "maxCount") &&
                            restriction[typedKey] !== null &&
                            restriction[typedKey] !== undefined
                        ) {
                            // 確保值不是 null 或 undefined
                            // TypeScript 現在知道值不是 null 或 undefined
                            updatedRestriction[typedKey] = restriction[typedKey] as number;
                        } else if (typedKey !== "minCount" && typedKey !== "maxCount") {
                            // 處理非數值屬性
                            updatedRestriction[typedKey] = restriction[typedKey] as string;
                        }
                    });

                    return updatedRestriction;
                }
                return r;
            });
            return {
                ...prev,
                [groupId]: updatedRestrictions,
            };
        });
    };

    return (
        <SchedulingContext.Provider
            value={{
                groupRestrictions,
                addRestriction: (groupId) => {
                    setGroupRestrictions((prev) => {
                        const newRestriction: GroupRestriction = {
                            minCount: 1,
                            maxCount: 1,
                            targetPosition: "所有",
                            groupName: groupId === "interviewers" ? "Interviewers" : "Interviewees",
                        };
                        return {
                            ...prev,
                            [groupId]: [...prev[groupId], newRestriction],
                        };
                    });
                },
                removeRestriction: (groupId, index) => {
                    setGroupRestrictions((prev) => {
                        if (prev[groupId].length <= 1) {
                            return prev;
                        }
                        const updatedRestrictions = prev[groupId].filter((_, i) => i !== index);
                        return {
                            ...prev,
                            [groupId]: updatedRestrictions,
                        };
                    });
                },
                generateSchedule,
                updateGroupRestriction,
            }}
        >
            {children}
        </SchedulingContext.Provider>
    );
};
