/**
 * 處理不同格式的時間輸入，統一轉換為系統格式
 */
export const formatTimeSlots = (timeString: string): string[] => {
    if (!timeString) return [];

    // 將全形數字轉換為半形數字
    timeString = convertFullWidthToHalfWidth(timeString);

    // 按逗號分割多個時間段
    const slots = timeString.split(",").map((slot) => slot.trim());

    return slots
        .flatMap((slot) => {
            // 檢查是否已經是標準格式 "yyyy-mm-ddThh:mm:ss/yyyy-mm-ddThh:mm:ss"
            if (slot.includes("/") && slot.includes("T")) {
                // 如果已經是標準格式，檢查是否需要拆分
                const [start, end] = slot.split("/");
                const startDate = new Date(start);
                const endDate = new Date(end);
                
                // 計算時間差（毫秒）
                const diffMs = endDate.getTime() - startDate.getTime();
                const diffHours = diffMs / (1000 * 60 * 60);
                
                // 如果超過一小時，拆分成每小時一個時間段
                if (diffHours > 1) {
                    return splitIntoHourlySlots(startDate, endDate);
                }
                return [slot];
            }

            // 處理 "7/31 20:00 - 21:00" 或 "7/31 20:00 ~ 21:00" 等類似格式
            // 支援多種分隔符號: "-", "~", "～", "－"
            const separators = ["-", "~", "～", "－"];
            let dateTime = "";
            let endTime = "";
            // 移除星期資訊，例如 "(一)"、"（Mon）"、"一"
            let slotCopy = slot.replace(/[（(][^）)]*[）)]/g, " ").replace(/[日一二三四五六]|Sun|Mon|Tue|Wed|Thu|Fri|Sat/g, " ");

            // 確保所有多餘的空格被移除
            slotCopy = slotCopy.replace(/\s+/g, " ").trim();
            
            // 尋找使用的分隔符號
            for (const separator of separators) {
                if (slotCopy.includes(separator)) {
                    [dateTime, endTime] = slotCopy.split(separator).map((part) => part.trim());
                    break;
                }
            }

            // 如果找到分隔符號且成功分割
            if (dateTime && endTime) {
                try {
                    // 進一步解析日期和時間
                    const dateTimeParts = dateTime.split(" ");
                    const date = dateTimeParts[0]; // 例如: "7/31"
                    const startTime = dateTimeParts[1] || "00:00"; // 例如: "20:00"

                    // 構建完整的日期時間
                    const currentYear = new Date().getFullYear();
                    const [month, day] = date.split("/");

                    // 創建開始和結束時間，使用本地時區
                    const startDateTime = new Date(currentYear, parseInt(month) - 1, parseInt(day));
                    const [startHour, startMinute] = startTime.split(":");
                    startDateTime.setHours(parseInt(startHour), parseInt(startMinute), 0, 0);

                    // 創建結束時間，結束日期可省略，例如: "21:00" 或 "7/31 21:00"
                    const endParts = endTime.split(" ");
                    const endClock = endParts[endParts.length - 1];
                    const endDate = endParts.length > 1 ? endParts[0] : "";
                    const endDateTime = new Date(startDateTime);
                    if (endDate) {
                        const [endMonth, endDay] = endDate.split("/");
                        endDateTime.setMonth(parseInt(endMonth) - 1, parseInt(endDay));
                    }
                    const [endHour, endMinute] = endClock.split(":");
                    endDateTime.setHours(parseInt(endHour), parseInt(endMinute), 0, 0);

                    if (endDateTime <= startDateTime) {
                        if (!endDate && parseInt(endHour) < parseInt(startHour)) {
                            // 沒有寫結束日期且結束時間較早，視為跨越午夜
                            endDateTime.setDate(endDateTime.getDate() + 1);
                        } else if (endDate && endDateTime.getMonth() === 0 && startDateTime.getMonth() === 11) {
                            // 跨年，例如 "12/31 22:00 - 1/1 01:00"
                            endDateTime.setFullYear(endDateTime.getFullYear() + 1);
                        }
                    }

                    // 無效或結束不晚於開始的時段不可用
                    if (!(endDateTime > startDateTime)) {
                        console.error(`無法解析時間格式: ${slot}`);
                        return [];
                    }

                    // 計算時間差（毫秒）
                    const diffMs = endDateTime.getTime() - startDateTime.getTime();
                    const diffHours = diffMs / (1000 * 60 * 60);
                    
                    // 如果時間差大於1小時，將其分割成多個1小時的時間段
                    if (diffHours > 1) {
                        return splitIntoHourlySlots(startDateTime, endDateTime);
                    }
                    
                    return [`${formatDateToString(startDateTime)}/${formatDateToString(endDateTime)}`];
                } catch (error) {
                    console.error(`無法解析時間格式: ${slot}`, error);
                    return []; // 返回空陣列表示無法解析
                }
            }

            // 無法解析的格式，返回空陣列
            if (slot.trim() === "") return [];
            return [slot]; // 返回原始格式
        })
        .filter(Boolean);
};

/**
 * 輔助函數：格式化日期為標準字符串
 */
export const formatDateToString = (date: Date): string => {
    const isoLike = date.toLocaleString("sv-SE").replace(" ", "T");
    return isoLike.substring(0, 19); // 去掉可能的毫秒部分
};

/**
 * 輔助函數：往前取整到半小時，對應日曆的格子
 */
export const floorToHalfHour = (date: Date): Date => {
    const floored = new Date(date);
    floored.setMinutes(floored.getMinutes() < 30 ? 0 : 30, 0, 0);
    return floored;
};

/**
 * 輔助函數：將長時間段拆分為每小時一個的時間段
 */
export const splitIntoHourlySlots = (startDate: Date, endDate: Date): string[] => {
    const slots: string[] = [];
    const currentSlotStart = new Date(startDate);
    
    // [0820] 調整為整點配對，非整點開始時往後取整，避免排到可用時間之前
    if (currentSlotStart.getMinutes() > 0 || currentSlotStart.getSeconds() > 0) {
        currentSlotStart.setHours(currentSlotStart.getHours() + 1, 0, 0, 0);
    }
    while (currentSlotStart < endDate) {
        // 創建當前時間段的結束時間（開始時間 + 1小時）
        const currentSlotEnd = new Date(currentSlotStart);
        currentSlotEnd.setHours(currentSlotEnd.getHours() + 1);
        
        // 如果剩餘時間不足1小時，則丟棄這個時間段
        if (currentSlotEnd > endDate) {
            break;
        }
        
        // 添加格式化後的時間段
        slots.push(`${formatDateToString(currentSlotStart)}/${formatDateToString(currentSlotEnd)}`);
        
        // 將開始時間往前移動60分鐘，準備下一個時間段
        // currentSlotStart.setMinutes(currentSlotStart.getMinutes() + 30);
        currentSlotStart.setMinutes(currentSlotEnd.getMinutes() + 60);
    }

    // 容不下整點時段（例如 10:30 - 11:45）時，從實際開始時間取一小時
    const firstHourEnd = new Date(startDate.getTime() + 60 * 60 * 1000);
    if (slots.length === 0 && firstHourEnd <= endDate) {
        slots.push(`${formatDateToString(startDate)}/${formatDateToString(firstHourEnd)}`);
    }

    return slots;
};

/**
 * 將全形數字和符號轉換為半形
 */
export const convertFullWidthToHalfWidth = (str: string): string => {
    if (!str) return '';
    
    // 全形數字的 Unicode 範圍為 U+FF10 到 U+FF19
    // 半形數字的 Unicode 範圍為 U+0030 到 U+0039
    let result = '';
    for (let i = 0; i < str.length; i++) {
        const char = str.charAt(i);
        const code = str.charCodeAt(i);
        
        // 全形數字 (０-９) 轉換為半形 (0-9)
        if (code >= 0xFF10 && code <= 0xFF19) {
            result += String.fromCharCode(code - 0xFF10 + 0x30);
        } 
        // 全形冒號 (：) 轉換為半形 (:)
        else if (code === 0xFF1A) {
            result += ':';
        }
        // 全形斜線 (／) 轉換為半形 (/)
        else if (code === 0xFF0F) {
            result += '/';
        }
        // 其他字符保持不變
        else {
            result += char;
        }
    }
    return result;
};

/**
 * 格式化時間範圍為易讀格式
 */
export const formatTimeRange = (startTime: string, endTime: string) => {
    if (!startTime || !endTime) return { date: "", time: "" };
    
    const startDate = new Date(startTime);
    const endDate = new Date(endTime);
    
    const month = startDate.getMonth() + 1;
    const day = startDate.getDate();
    
    const startHours = startDate.getHours().toString().padStart(2, "0");
    const startMinutes = startDate.getMinutes().toString().padStart(2, "0");
    const endHours = endDate.getHours().toString().padStart(2, "0");
    const endMinutes = endDate.getMinutes().toString().padStart(2, "0");

    return {
        date: `${month}/${day}`,
        time: `${startHours}:${startMinutes} ~ ${endHours}:${endMinutes}`,
    };
};
