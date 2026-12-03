export interface ReviewRecord {
    id: string; city?: string; school?: string; grade: string; cls: string; seat: string;
    studentName: string; parentName: string; signatureUrl?: string; pdfUrl?: string;
}

const clean = (value?: string) => (value || '').normalize('NFKC').trim().replace(/\s+/g, '').toLowerCase();
const looksLikeTest = (value?: string) => /^(?:test|testing|測試|www|\d+)$/i.test(clean(value));

export function reviewConsentRecords(records: ReviewRecord[]): Map<string, string[]> {
    const groups = new Map<string, ReviewRecord[]>();
    for (const record of records) {
        const parts = [record.city, record.school, record.studentName, record.parentName].map(clean);
        if (parts.every(Boolean)) {
            const key = JSON.stringify(parts);
            groups.set(key, [...(groups.get(key) || []), record]);
        }
    }
    const result = new Map<string, string[]>();
    for (const record of records) {
        const notes: string[] = [];
        if ([record.school, record.studentName, record.parentName].some(looksLikeTest)) notes.push('可能為測試資料，請確認');
        if (!record.signatureUrl || !record.pdfUrl) notes.push('缺少簽名或 PDF 連結');
        const key = JSON.stringify([record.city, record.school, record.studentName, record.parentName].map(clean));
        const matches = groups.get(key) || [];
        if (matches.length > 1) notes.push('姓名相同且重複送出，請核對班級、座號與意願');
        if (notes.length) result.set(record.id, notes);
    }
    return result;
}

export function hasSuspiciousInput(school: string, studentName: string, parentName: string): boolean {
    return [school, studentName, parentName].some(looksLikeTest);
}
