import React, { useRef, useState } from 'react';
import SignatureCanvas from 'react-signature-canvas';
import { db, storage } from '../firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { motion } from 'framer-motion';
import { CheckCircle, Loader2, Eraser, PenTool, AlertCircle, User, GraduationCap, Users, Hash, MapPin, School, Circle, Mail, Download } from 'lucide-react';
import confetti from 'canvas-confetti';
import { sendConsentEmail } from '../utils/emailService';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { notifySignatureFailure } from '../utils/notificationService';
import { hasSuspiciousInput } from '../utils/consentReview';

interface FormData {
    city: string;
    school: string;
    grade: string;
    cls: string;
    seat: string;
    studentName: string;
    parentName: string;
    email: string;
    isAgreed: string; // 'yes' or 'no'
}

const TAIWAN_CITIES = [
    "臺北市", "新北市", "基隆市", "桃園市", "新竹市", "新竹縣", "苗栗縣",
    "臺中市", "彰化縣", "南投縣", "雲林縣", "嘉義市", "嘉義縣", "臺南市",
    "高雄市", "屏東縣", "宜蘭縣", "花蓮縣", "臺東縣", "澎湖縣", "金門縣", "連江縣"
];
const MAX_CONSENT_PDF_BYTES = 10 * 1024 * 1024;

const safeStorageName = (value: string) => {
    const sanitized = value
        .trim()
        .replace(/[\\/:*?"<>|#%]/g, '_')
        .replace(/\s+/g, '_')
        .slice(0, 80);
    return sanitized || '未命名';
};

const SignatureForm: React.FC = () => {
    const sigCanvas = useRef<SignatureCanvas>(null);
    const pdfRef = useRef<HTMLDivElement>(null); // Reference for the PDF template
    const [formData, setFormData] = useState<FormData>({
        city: '',
        school: '',
        grade: '',
        cls: '',
        seat: '',
        studentName: '',
        parentName: '',
        email: '',
        isAgreed: '' // Default empty to force selection
    });
    const [loading, setLoading] = useState(false);
    const [submitted, setSubmitted] = useState(false);
    const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
    const [signatureImage, setSignatureImage] = useState<string | null>(null); // Store signature for PDF
    const [submissionWarning, setSubmissionWarning] = useState<string | null>(null);

    // Pen State
    const [penColor, setPenColor] = useState('black');
    const [penWidth, setPenWidth] = useState(2); // Default thickness

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const clearCanvas = () => {
        sigCanvas.current?.clear();
    };

    const triggerConfetti = () => {
        const duration = 3 * 1000;
        const animationEnd = Date.now() + duration;
        const defaults = { startVelocity: 30, spread: 360, ticks: 60, zIndex: 0 };

        const randomInRange = (min: number, max: number) => Math.random() * (max - min) + min;

        const interval = setInterval(function () {
            const timeLeft = animationEnd - Date.now();

            if (timeLeft <= 0) {
                return clearInterval(interval);
            }

            const particleCount = 50 * (timeLeft / duration);
            confetti({ ...defaults, particleCount, origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 } });
            confetti({ ...defaults, particleCount, origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 } });
        }, 250);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        const normalizedFormData: FormData = {
            ...formData,
            city: formData.city.trim(),
            school: formData.school.trim(),
            grade: formData.grade.trim(),
            cls: formData.cls.trim(),
            seat: formData.seat.trim(),
            studentName: formData.studentName.trim(),
            parentName: formData.parentName.trim(),
            email: formData.email.trim(),
        };

        const missingFields = [
            ['縣市', normalizedFormData.city],
            ['學校', normalizedFormData.school],
            ['年級', normalizedFormData.grade],
            ['班級', normalizedFormData.cls],
            ['座號', normalizedFormData.seat],
            ['學生姓名', normalizedFormData.studentName],
            ['家長姓名', normalizedFormData.parentName],
            ['電子郵件', normalizedFormData.email],
        ].filter(([, value]) => !value).map(([label]) => label);

        if (missingFields.length) {
            alert(`請確認以下欄位已填寫：${missingFields.join('、')}`);
            return;
        }

        if (!/^\d+$/.test(normalizedFormData.grade) || !/^\d+$/.test(normalizedFormData.seat)) {
            alert('年級與座號請填寫數字。');
            return;
        }

        if (normalizedFormData.cls.length > 20) {
            alert('班級欄位最多 20 個字，請縮短後再送出。');
            return;
        }

        if (normalizedFormData.email.toLowerCase().endsWith('@gmail.co')) {
            alert(
                '這個 gmail.co 網域沒有收信紀錄，無法寄送備份。請修正電子郵件地址後再送出；資料尚未保存。若原本要使用 Gmail，請確認是否應為 gmail.com。',
            );
            return;
        }

        if (!formData.isAgreed) {
            alert('請選擇是否同意授權！');
            return;
        }

        if (sigCanvas.current?.isEmpty()) {
            alert('請先簽名！');
            return;
        }

        if (hasSuspiciousInput(normalizedFormData.school, normalizedFormData.studentName, normalizedFormData.parentName)
            && !window.confirm('學校或姓名看起來可能是測試內容，請再次確認填寫正確。仍要繼續送出嗎？')) return;

        if (!window.confirm(`請確認資料：\n${normalizedFormData.city} ${normalizedFormData.school}\n${normalizedFormData.grade} 年 ${normalizedFormData.cls} 班 ${normalizedFormData.seat} 號\n學生：${normalizedFormData.studentName}\n家長：${normalizedFormData.parentName}\n授權意願：${normalizedFormData.isAgreed === 'yes' ? '同意' : '不同意'}\n\n確認送出嗎？`)) return;

        setFormData(normalizedFormData);
        setLoading(true);
        setSubmissionWarning(null);

        let currentStage: 'prepare' | 'generate_pdf' | 'upload_pdf' | 'get_pdf_url' | 'upload_signature' | 'save_firestore' | 'send_email' | 'complete' = 'prepare';
        let progress = 0;
        let signatureDocId: string | undefined;
        let pdfBlobSize: number | undefined;
        let pdfBlobType = '未提供';
        let pdfStoragePath = '';

        try {
            // 1. Get Signature Image
            currentStage = 'prepare';
            progress = 5;
            const canvas = sigCanvas.current?.getCanvas();
            if (!canvas) throw new Error('簽名畫布不存在');
            const signatureDataUrl = canvas.toDataURL('image/png');
            setSignatureImage(signatureDataUrl); // Update state for PDF rendering

            // Wait a bit for the state to update and the hidden PDF component to re-render with the signature
            await new Promise(resolve => setTimeout(resolve, 500));

            // 2. Generate PDF
            currentStage = 'generate_pdf';
            progress = 20;
            if (!pdfRef.current) throw new Error("PDF Template not found");

            const pdfCanvas = await html2canvas(pdfRef.current, {
                // 1.25 搭配 jsPDF 壓縮即可維持 A4 閱讀清晰度，並降低手機處理負擔。
                scale: 1.25,
                useCORS: true,
                logging: false
            });

            const imgData = pdfCanvas.toDataURL('image/png');
            const pdf = new jsPDF({
                orientation: 'p',
                unit: 'mm',
                format: 'a4',
                compress: true,
            });
            const pdfWidth = pdf.internal.pageSize.getWidth();
            const pdfHeight = (pdfCanvas.height * pdfWidth) / pdfCanvas.width;

            pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
            const pdfBlob = pdf.output('blob');
            pdfBlobSize = pdfBlob.size;
            pdfBlobType = pdfBlob.type || '未提供';
            if (pdfBlob.size >= MAX_CONSENT_PDF_BYTES) {
                throw new Error(`PDF 檔案過大（${(pdfBlob.size / 1024 / 1024).toFixed(1)} MB）`);
            }

            // 3. Upload PDF to Firebase Storage
            currentStage = 'upload_pdf';
            progress = 40;
            const timestamp = Date.now();
            const pdfFileName = `${safeStorageName(normalizedFormData.city)}_${safeStorageName(normalizedFormData.school)}_${safeStorageName(normalizedFormData.studentName)}_${timestamp}.pdf`;
            pdfStoragePath = `consents/${pdfFileName}`;
            const storageRef = ref(storage, pdfStoragePath);

            await uploadBytes(storageRef, pdfBlob, { contentType: 'application/pdf' });
            currentStage = 'get_pdf_url';
            progress = 50;
            const pdfDownloadURL = await getDownloadURL(storageRef);
            setDownloadUrl(pdfDownloadURL);



            // Re-upload signature image for dashboard compatibility
            currentStage = 'upload_signature';
            progress = 60;
            const sigBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!sigBlob) throw new Error('簽名圖檔產生失敗');
            const sigFileName = `sig_${safeStorageName(normalizedFormData.city)}_${safeStorageName(normalizedFormData.school)}_${safeStorageName(normalizedFormData.studentName)}_${timestamp}.png`;
            const sigRef = ref(storage, `signatures/${sigFileName}`);
            await uploadBytes(sigRef, sigBlob, { contentType: 'image/png' });
            const sigDownloadURL = await getDownloadURL(sigRef);

            // 4. Save the signed record. The Firestore trigger sends the success notification.
            currentStage = 'save_firestore';
            progress = 80;
            const signatureDoc = await addDoc(collection(db, "signatures"), {
                ...normalizedFormData,
                signatureUrl: sigDownloadURL,
                pdfUrl: pdfDownloadURL,
                isAgreed: normalizedFormData.isAgreed === 'yes', // Store as boolean for easier filtering
                timestamp: serverTimestamp(),
                userAgent: navigator.userAgent
            });
            signatureDocId = signatureDoc.id;

            // 5. Send Email with PDF Link
            currentStage = 'send_email';
            progress = 90;
            if (formData.email) {
                const emailResult = await sendConsentEmail({
                    to_email: normalizedFormData.email,
                    to_name: normalizedFormData.parentName,
                    city: normalizedFormData.city,
                    school: normalizedFormData.school,
                    student_name: normalizedFormData.studentName,
                    grade: normalizedFormData.grade,
                    cls: normalizedFormData.cls,
                    seat: normalizedFormData.seat,
                    signature_url: pdfDownloadURL,
                    timestamp: new Date().toLocaleString('zh-TW'),
                    pdf_link: pdfDownloadURL,
                    is_agreed_text: normalizedFormData.isAgreed === 'yes' ? '【同意】' : '【不同意】'
                });
                if (emailResult.status !== 'success') {
                    const message = `Email 通知寄送失敗：${emailResult.message}`;
                    setSubmissionWarning('同意書已成功保存，但備份 Email 暫時寄送失敗；請先下載 PDF，管理者已收到錯誤通知。');
                    notifySignatureFailure({
                        stage: currentStage,
                        progress,
                        message,
                        context: 'SignatureForm.handleSubmit',
                        recordId: signatureDocId,
                    });
                }
            }

            currentStage = 'complete';
            progress = 100;
            setSubmitted(true);
            triggerConfetti();
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const errorCode = typeof error === 'object' && error !== null && 'code' in error
                ? String((error as { code?: unknown }).code ?? '')
                : '';
            const isPdfStorageStage = currentStage === 'upload_pdf' || currentStage === 'get_pdf_url';
            const pdfDiagnostics = isPdfStorageStage
                ? `；PDF大小：${pdfBlobSize === undefined ? '未取得' : `${(pdfBlobSize / 1024 / 1024).toFixed(2)} MB`}；Blob MIME：${pdfBlobType}；上傳 MIME：application/pdf；路徑：${pdfStoragePath || '尚未建立'}`
                : '';
            const detailedErrorMessage = `${errorMessage}${errorCode ? `（Firebase code: ${errorCode}）` : ''}${pdfDiagnostics}`;
            console.error('Error submitting form:', {
                error,
                stage: currentStage,
                progress,
                pdfBlobSize,
                pdfBlobType,
                pdfStoragePath,
                errorCode,
            });
            notifySignatureFailure({
                stage: currentStage,
                progress,
                message: detailedErrorMessage,
                context: 'SignatureForm.handleSubmit',
                recordId: signatureDocId,
            });
            if (signatureDocId) {
                setSubmissionWarning('同意書已成功保存，但後續通知處理失敗；請先下載 PDF，管理者已收到錯誤通知。');
                setSubmitted(true);
            } else {
                alert("上傳失敗，請稍後再試。");
            }
        } finally {
            setLoading(false);
        }
    };

    if (submitted) {
        return (
            <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex flex-col items-center justify-center p-12 bg-white/90 backdrop-blur-xl rounded-3xl shadow-2xl text-center border-4 border-vibrant-green/20"
            >
                <motion.div
                    initial={{ scale: 0, rotate: -180 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ type: "spring", stiffness: 200, damping: 10 }}
                    className="text-vibrant-green mb-6 bg-green-100 p-6 rounded-full"
                >
                    <CheckCircle size={80} />
                </motion.div>
                <h2 className="text-4xl font-heading font-bold text-gray-800 mb-4">簽署完成！🎉</h2>
                {submissionWarning ? (
                    <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4 text-base mb-8 font-medium">
                        {submissionWarning}
                    </p>
                ) : (
                    <p className="text-gray-600 text-xl mb-8 font-medium">感謝您的配合，資料已成功送出。</p>
                )}

                <div className="flex flex-col gap-4 w-full max-w-xs">
                    {downloadUrl && (
                        <motion.a
                            href={downloadUrl}
                            target="_blank"
                            download={`consent_form_${formData.studentName}.pdf`}
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.95 }}
                            className="flex items-center justify-center gap-2 px-8 py-4 bg-vibrant-blue text-white rounded-full font-bold text-lg shadow-lg hover:bg-blue-600 transition-all"
                        >
                            <Download size={20} />
                            下載完整同意書 (PDF)
                        </motion.a>
                    )}

                    <motion.button
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.95 }}
                        onClick={() => window.location.reload()}
                        className="px-8 py-4 bg-gray-100 text-gray-600 rounded-full font-bold text-lg hover:bg-gray-200 transition-all"
                    >
                        返回首頁
                    </motion.button>
                </div>
            </motion.div>
        );
    }

    return (
        <>
            <motion.form
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6 }}
                onSubmit={handleSubmit}
                className="space-y-8 bg-white/80 backdrop-blur-xl p-8 md:p-10 rounded-[2rem] shadow-2xl border border-white/60 relative overflow-hidden"
            >
                {/* Top Gradient Border */}
                <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-vibrant-blue via-vibrant-purple to-vibrant-pink"></div>

                {/* Consent Box */}
                <div className="bg-gradient-to-r from-vibrant-yellow/10 to-orange-50 border-l-8 border-vibrant-yellow p-6 md:p-8 rounded-r-2xl shadow-md">
                    <div className="flex items-start gap-4 md:gap-6">
                        <div className="bg-vibrant-yellow/20 p-3 rounded-full shrink-0">
                            <AlertCircle className="text-vibrant-orange" size={32} />
                        </div>
                        <div className="text-base md:text-lg text-gray-700 leading-relaxed font-medium">
                            <strong className="block mb-2 text-vibrant-orange text-xl md:text-2xl font-heading">同意書內容</strong>
                            本人同意 貴校於教育活動範圍內，拍攝、錄影及使用本人子女之肖像（包含照片及動態影像），並授權 貴校用於教育推廣、成果發表及校園網頁等非營利目的。
                        </div>
                    </div>

                    {/* Agreement Options */}
                    <div className="mt-8 flex flex-col sm:flex-row gap-4">
                        <label className={`flex-1 flex items-center justify-center gap-3 p-4 rounded-2xl border-2 cursor-pointer transition-all ${formData.isAgreed === 'yes' ? 'bg-green-50 border-vibrant-green text-vibrant-green shadow-md' : 'bg-white border-gray-100 text-gray-400 hover:border-gray-200'}`}>
                            <input
                                type="radio"
                                name="isAgreed"
                                value="yes"
                                checked={formData.isAgreed === 'yes'}
                                onChange={handleChange}
                                className="hidden"
                            />
                            <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${formData.isAgreed === 'yes' ? 'border-vibrant-green bg-vibrant-green' : 'border-gray-300'}`}>
                                {formData.isAgreed === 'yes' && <div className="w-2.5 h-2.5 rounded-full bg-white" />}
                            </div>
                            <span className="font-bold text-lg">我同意授權</span>
                        </label>

                        <label className={`flex-1 flex items-center justify-center gap-3 p-4 rounded-2xl border-2 cursor-pointer transition-all ${formData.isAgreed === 'no' ? 'bg-red-50 border-vibrant-pink text-vibrant-pink shadow-md' : 'bg-white border-gray-100 text-gray-400 hover:border-gray-200'}`}>
                            <input
                                type="radio"
                                name="isAgreed"
                                value="no"
                                checked={formData.isAgreed === 'no'}
                                onChange={handleChange}
                                className="hidden"
                            />
                            <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${formData.isAgreed === 'no' ? 'border-vibrant-pink bg-vibrant-pink' : 'border-gray-300'}`}>
                                {formData.isAgreed === 'no' && <div className="w-2.5 h-2.5 rounded-full bg-white" />}
                            </div>
                            <span className="font-bold text-lg">我不同意授權</span>
                        </label>
                    </div>
                </div>

                {/* School Info Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="group">
                        <label className="flex items-center gap-2 text-sm font-bold text-gray-600 mb-2 group-focus-within:text-gray-800 transition-colors">
                            縣市
                        </label>
                        <div className="relative">
                            <div className="absolute left-3 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-vibrant-teal bg-teal-50 transition-colors">
                                <MapPin size={18} />
                            </div>
                            <select
                                name="city"
                                required
                                value={formData.city}
                                onChange={handleChange}
                                className="w-full pl-12 pr-4 py-3.5 bg-gray-50/50 border-2 border-gray-100 rounded-2xl focus:ring-4 focus:ring-opacity-20 outline-none transition-all text-gray-700 font-bold focus:ring-vibrant-teal focus:border-vibrant-teal appearance-none cursor-pointer"
                            >
                                <option value="" disabled>請選擇縣市</option>
                                {TAIWAN_CITIES.map(city => (
                                    <option key={city} value={city}>{city}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <InputField
                        label="學校名稱" name="school" type="text" placeholder="例如：石門國小"
                        icon={<School size={18} />} color="teal"
                        onChange={handleChange}
                    />
                </div>

                {/* Student Info Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <InputField
                        label="年級" name="grade" type="number" placeholder="1"
                        icon={<GraduationCap size={18} />} color="blue"
                        onChange={handleChange}
                    />
                    <InputField
                        label="班級" name="cls" type="text" placeholder="例如：2、甲"
                        icon={<Users size={18} />} color="blue"
                        maxLength={20}
                        onChange={handleChange}
                    />
                    <InputField
                        label="座號" name="seat" type="number" placeholder="5"
                        icon={<Hash size={18} />} color="blue"
                        onChange={handleChange}
                    />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <InputField
                        label="學生姓名" name="studentName" type="text" placeholder="學生姓名"
                        icon={<User size={18} />} color="pink"
                        onChange={handleChange}
                    />
                    <InputField
                        label="家長姓名" name="parentName" type="text" placeholder="家長姓名"
                        icon={<User size={18} />} color="pink"
                        onChange={handleChange}
                    />
                </div>

                {/* Email & Signature Section */}
                <div className="bg-white/60 backdrop-blur-md p-6 md:p-8 rounded-3xl border-2 border-vibrant-blue/10 shadow-xl space-y-8 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-vibrant-purple/10 rounded-full blur-3xl -mr-16 -mt-16 pointer-events-none"></div>
                    <div className="absolute bottom-0 left-0 w-32 h-32 bg-vibrant-orange/10 rounded-full blur-3xl -ml-16 -mb-16 pointer-events-none"></div>

                    {/* Email Field */}
                    <div className="grid grid-cols-1 relative">
                        <InputField
                            label="電子郵件 (必填，用於接收備份)" name="email" type="email" placeholder="example@email.com"
                            icon={<Mail size={18} />} color="orange"
                            onChange={handleChange}
                        />
                    </div>

                    {/* Signature Area */}
                    <div className="space-y-4 relative">
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
                            <label className="flex items-center gap-3 font-bold text-2xl">
                                <div className="bg-gradient-to-br from-vibrant-orange to-vibrant-pink p-2.5 rounded-xl text-white shadow-lg shadow-vibrant-orange/30">
                                    <PenTool size={24} />
                                </div>
                                <span className="bg-clip-text text-transparent bg-gradient-to-r from-gray-800 to-gray-600">
                                    請在此簽名
                                </span>
                            </label>

                            {/* Pen Controls */}
                            <div className="flex items-center gap-4 bg-white p-2 rounded-2xl border border-gray-100 shadow-sm">
                                {/* Colors */}
                                <div className="flex gap-2 pr-4 border-r border-gray-200">
                                    <button type="button" onClick={() => setPenColor('black')} className={`w-8 h-8 rounded-full bg-black transition-all shadow-sm ${penColor === 'black' ? 'scale-110 ring-2 ring-offset-2 ring-gray-400' : 'hover:scale-105 hover:shadow-md'}`} title="黑色" />
                                    <button type="button" onClick={() => setPenColor('#2563eb')} className={`w-8 h-8 rounded-full bg-blue-600 transition-all shadow-sm ${penColor === '#2563eb' ? 'scale-110 ring-2 ring-offset-2 ring-blue-400' : 'hover:scale-105 hover:shadow-md'}`} title="藍色" />
                                    <button type="button" onClick={() => setPenColor('#dc2626')} className={`w-8 h-8 rounded-full bg-red-600 transition-all shadow-sm ${penColor === '#dc2626' ? 'scale-110 ring-2 ring-offset-2 ring-red-400' : 'hover:scale-105 hover:shadow-md'}`} title="紅色" />
                                </div>

                                {/* Thickness */}
                                <div className="flex gap-2 items-center">
                                    <button type="button" onClick={() => setPenWidth(1)} className={`p-2 rounded-lg transition-all ${penWidth === 1 ? 'bg-gray-100 text-gray-900 shadow-inner' : 'text-gray-400 hover:bg-gray-50'}`} title="細">
                                        <Circle size={8} fill="currentColor" />
                                    </button>
                                    <button type="button" onClick={() => setPenWidth(2.5)} className={`p-2 rounded-lg transition-all ${penWidth === 2.5 ? 'bg-gray-100 text-gray-900 shadow-inner' : 'text-gray-400 hover:bg-gray-50'}`} title="中">
                                        <Circle size={12} fill="currentColor" />
                                    </button>
                                    <button type="button" onClick={() => setPenWidth(5)} className={`p-2 rounded-lg transition-all ${penWidth === 5 ? 'bg-gray-100 text-gray-900 shadow-inner' : 'text-gray-400 hover:bg-gray-50'}`} title="粗">
                                        <Circle size={16} fill="currentColor" />
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="relative group">
                            {/* Gradient Border Container */}
                            <div className="p-1.5 bg-gradient-to-r from-vibrant-blue via-vibrant-purple to-vibrant-pink rounded-[2rem] shadow-xl shadow-vibrant-purple/20 transition-all duration-300 group-hover:shadow-vibrant-purple/40 group-hover:scale-[1.005]">
                                <div className="bg-white rounded-[1.7rem] overflow-hidden relative h-72">
                                    <SignatureCanvas
                                        ref={sigCanvas}
                                        penColor={penColor}
                                        minWidth={penWidth * 0.5}
                                        maxWidth={penWidth * 1.5}
                                        canvasProps={{
                                            className: "w-full h-full cursor-crosshair",
                                        }}
                                        backgroundColor="rgba(255,255,255,0)"
                                    />

                                    {/* Watermark */}
                                    <div className="absolute bottom-4 right-6 pointer-events-none text-sm font-bold text-gray-100 select-none tracking-[0.2em] uppercase">
                                        Signature Pad
                                    </div>
                                </div>
                            </div>

                            <motion.button
                                type="button"
                                whileHover={{ scale: 1.1, rotate: 10 }}
                                whileTap={{ scale: 0.9 }}
                                onClick={clearCanvas}
                                className="absolute top-6 right-6 p-3 bg-white/90 backdrop-blur text-gray-500 rounded-full hover:bg-red-50 hover:text-red-500 transition-colors shadow-lg border border-gray-100 z-10"
                                title="清除重簽"
                            >
                                <Eraser size={20} />
                            </motion.button>
                        </div>
                    </div>
                </div>

                {/* Submit Button */}
                <motion.button
                    type="submit"
                    disabled={loading}
                    whileHover={{ scale: 1.02, translateY: -2 }}
                    whileTap={{ scale: 0.98 }}
                    className={`w-full py-5 px-6 rounded-2xl text-white font-bold text-xl shadow-xl transition-all flex items-center justify-center gap-3 ${loading
                        ? 'bg-gray-400 cursor-not-allowed'
                        : 'bg-gradient-to-r from-vibrant-blue via-vibrant-purple to-vibrant-pink hover:shadow-vibrant-purple/40'
                        }`}
                >
                    {loading ? (
                        <>
                            <Loader2 className="animate-spin" />
                            處理中...
                        </>
                    ) : (
                        '✨ 送出同意書 ✨'
                    )}
                </motion.button>
            </motion.form>

            {/* Hidden PDF Template */}
            <div style={{ position: 'absolute', top: -9999, left: -9999 }}>
                <div ref={pdfRef} style={{ width: '210mm', minHeight: '297mm', padding: '48px', backgroundColor: '#ffffff', color: '#111827', fontFamily: 'sans-serif', position: 'relative' }}>
                    {/* Header */}
                    <div style={{ textAlign: 'center', marginBottom: '40px', borderBottom: '2px solid #1f2937', paddingBottom: '24px' }}>
                        <h1 style={{ fontSize: '30px', fontWeight: 'bold', marginBottom: '8px', letterSpacing: '0.1em' }}>學生活動肖像使用授權同意書</h1>
                        <p style={{ fontSize: '18px', color: '#4b5563' }}>{formData.city} {formData.school}</p>
                    </div>

                    {/* Content */}
                    <div style={{ marginBottom: '40px', lineHeight: '1.6', fontSize: '18px' }}>
                        <p style={{ marginBottom: '24px' }}>
                            親愛的家長您好：
                        </p>
                        <p style={{ marginBottom: '24px' }}>
                            為記錄學生在校學習歷程與活動成果，本校將於教育活動範圍內，拍攝、錄影及使用 貴子弟之肖像（包含照片及動態影像）。
                        </p>
                        <p>
                            茲同意並授權 貴校將上述影像資料用於教育推廣、成果發表、校園網頁、平面刊物及非營利之教育目的使用。
                        </p>
                        <div style={{ marginTop: '32px', border: '2px solid #1f2937', borderRadius: '8px', backgroundColor: formData.isAgreed === 'yes' ? '#f0fdf4' : '#fef2f2', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px', minHeight: '40px' }}>
                            <p style={{ fontSize: '22px', fontWeight: 'bold', margin: 0, color: formData.isAgreed === 'yes' ? '#166534' : '#991b1b', letterSpacing: '2px' }}>
                                簽署意願：{formData.isAgreed === 'yes' ? '【 我同意授權 】' : '【 我不同意授權 】'}
                            </p>
                        </div>
                    </div>

                    {/* Student Info Table */}
                    <div style={{ marginBottom: '40px' }}>
                        <h3 style={{ fontSize: '20px', fontWeight: 'bold', marginBottom: '16px', borderLeft: '4px solid #1f2937', paddingLeft: '12px' }}>學生基本資料</h3>
                        <table style={{ width: '100%', borderCollapse: 'collapse', border: '1px solid #9ca3af' }}>
                            <tbody>
                                <tr>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px', backgroundColor: '#f9fafb', fontWeight: 'bold', width: '128px' }}>就讀學校</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px' }} colSpan={3}>{formData.city} {formData.school}</td>
                                </tr>
                                <tr>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px', backgroundColor: '#f9fafb', fontWeight: 'bold', width: '128px' }}>學生姓名</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px' }}>{formData.studentName}</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px', backgroundColor: '#f9fafb', fontWeight: 'bold', width: '128px' }}>就讀班級</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px' }}>{formData.grade} 年 {formData.cls} 班</td>
                                </tr>
                                <tr>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px', backgroundColor: '#f9fafb', fontWeight: 'bold' }}>座號</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px' }}>{formData.seat}</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px', backgroundColor: '#f9fafb', fontWeight: 'bold' }}>家長姓名</td>
                                    <td style={{ border: '1px solid #9ca3af', padding: '16px' }}>{formData.parentName}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    {/* Signature Section */}
                    <div style={{ marginTop: '64px' }}>
                        <h3 style={{ fontSize: '20px', fontWeight: 'bold', marginBottom: '24px', borderLeft: '4px solid #1f2937', paddingLeft: '12px' }}>家長簽署</h3>
                        <div style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '24px', height: '192px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f9fafb', position: 'relative' }}>
                            {signatureImage ? (
                                <img src={signatureImage} alt="家長簽名" style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} />
                            ) : (
                                <span style={{ color: '#9ca3af' }}>（簽名處）</span>
                            )}
                            <div style={{ position: 'absolute', bottom: '8px', right: '16px', fontSize: '14px', color: '#6b7280' }}>
                                簽署日期：{new Date().toLocaleDateString('zh-TW')}
                            </div>
                        </div>
                    </div>

                    {/* Footer */}
                    <div style={{ position: 'absolute', bottom: '40px', left: '0', width: '100%', textAlign: 'center', fontSize: '14px', color: '#9ca3af' }}>
                        本文件由線上簽名系統自動生成，具備同等法律效力。
                    </div>
                </div>
            </div>
        </>
    );
};

// Reusable Input Component with Colorful Styles
interface InputFieldProps {
    label: string;
    name: string;
    type: string;
    placeholder: string;
    icon: React.ReactNode;
    color: 'blue' | 'pink' | 'orange' | 'teal';
    onChange: React.ChangeEventHandler<HTMLInputElement>;
    maxLength?: number;
}

const InputField = ({ label, name, type, placeholder, icon, color, onChange, maxLength }: InputFieldProps) => {
    const colorClasses: Record<InputFieldProps['color'], string> = {
        blue: "focus:ring-vibrant-blue focus:border-vibrant-blue text-vibrant-blue",
        pink: "focus:ring-vibrant-pink focus:border-vibrant-pink text-vibrant-pink",
        orange: "focus:ring-vibrant-orange focus:border-vibrant-orange text-vibrant-orange",
        teal: "focus:ring-vibrant-teal focus:border-vibrant-teal text-vibrant-teal",
    };

    const iconColorClasses: Record<InputFieldProps['color'], string> = {
        blue: "text-vibrant-blue bg-blue-50",
        pink: "text-vibrant-pink bg-pink-50",
        orange: "text-vibrant-orange bg-orange-50",
        teal: "text-vibrant-teal bg-teal-50",
    };

    return (
        <div className="group">
            <label className="flex items-center gap-2 text-sm font-bold text-gray-600 mb-2 group-focus-within:text-gray-800 transition-colors">
                {label}
            </label>
            <div className="relative">
                <div className={`absolute left-3 top-1/2 -translate-y-1/2 p-1.5 rounded-md ${iconColorClasses[color]} transition-colors`}>
                    {icon}
                </div>
                <input
                    type={type}
                    name={name}
                    required
                    placeholder={placeholder}
                    maxLength={maxLength}
                    className={`w-full pl-12 pr-4 py-3.5 bg-gray-50/50 border-2 border-gray-100 rounded-2xl focus:ring-4 focus:ring-opacity-20 outline-none transition-all placeholder-gray-300 text-gray-700 font-bold ${colorClasses[color]}`}
                    onChange={onChange}
                />
            </div>
        </div>
    );
};

export default SignatureForm;
