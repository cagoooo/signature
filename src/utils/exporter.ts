import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';

interface SignatureData {
    id: string;
    studentName: string;
    parentName: string;
    grade: string;
    cls: string;
    seat: string;
    signatureUrl: string;
    timestamp: { toDate(): Date } | null;
}

export const exportToExcel = async (signatures: SignatureData[], fileName: string = 'signatures_export') => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Signatures');
    const headers = ['年級', '班級', '座號', '學生姓名', '家長姓名', '簽署時間', '簽名檔連結'];
    const widths = [10, 10, 10, 15, 15, 25, 50];
    worksheet.columns = headers.map((header, i) => ({ header, width: widths[i] }));

    signatures.forEach(sig => {
        worksheet.addRow([
            sig.grade,
            sig.cls,
            sig.seat,
            sig.studentName,
            sig.parentName,
            sig.timestamp?.toDate ? sig.timestamp.toDate().toLocaleString() : new Date().toLocaleString(),
            sig.signatureUrl,
        ]);
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const dateStr = new Date().toISOString().split('T')[0];
    saveAs(
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `${fileName}_${dateStr}.xlsx`,
    );
};
