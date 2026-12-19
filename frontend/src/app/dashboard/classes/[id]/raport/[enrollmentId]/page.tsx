'use client';

import { useState, useEffect, useCallback } from 'react';
import axios from '@/lib/axios';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Download, ArrowLeft, Loader2, Send, CheckCircle2, Lock } from 'lucide-react';
import toast from 'react-hot-toast';

export default function RaportPage() {
    const params = useParams();
    const router = useRouter();
    const classId = params.id as string;
    const enrollmentId = params.enrollmentId as string;

    const { hasRole } = useAuth();
    const isSensei = hasRole('Sensei') || hasRole('Admin') || hasRole('Super Admin');
    const isSiswa = hasRole('Siswa');

    const [studyClass, setStudyClass] = useState<any>(null);
    const [enrollment, setEnrollment] = useState<any>(null);
    const [grades, setGrades] = useState<any[]>([]);
    const [attendances, setAttendances] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
    const [publishing, setPublishing] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [isMobile, setIsMobile] = useState<boolean | null>(null);

    const fetchData = useCallback(async () => {
        try {
            const enrollmentsRes = await axios.get(`/api/enrollments/${enrollmentId}`);
            setEnrollment(enrollmentsRes.data);

            const gradesRes = await axios.get('/api/grades', {
                params: { study_class_id: classId, enrollment_id: enrollmentId, per_page: 200 }
            });
            let gradeData = gradesRes.data?.data ?? gradesRes.data;
            gradeData = Array.isArray(gradeData) ? gradeData : [];
            let reportClassId = classId;

            if (gradeData.length === 0) {
                const enrollmentGradesRes = await axios.get('/api/grades', {
                    params: { enrollment_id: enrollmentId, per_page: 200 }
                });
                const enrollmentGrades = enrollmentGradesRes.data?.data ?? enrollmentGradesRes.data;
                const allGrades = Array.isArray(enrollmentGrades) ? enrollmentGrades : [];
                const fallbackClassId = allGrades.find((grade: any) => grade.study_class_id != null)?.study_class_id;

                if (fallbackClassId != null) {
                    reportClassId = String(fallbackClassId);
                    gradeData = allGrades.filter((grade: any) => String(grade.study_class_id) === reportClassId);
                } else {
                    gradeData = allGrades;
                }
            }

            const classRes = await axios.get(`/api/study-classes/${reportClassId}`);
            setStudyClass(classRes.data);
            setGrades(gradeData);

            const attendancesRes = await axios.get('/api/attendances', {
                params: { enrollment_id: enrollmentId, study_class_id: reportClassId, per_page: 200 }
            });
            const attendanceData = attendancesRes.data?.data ?? attendancesRes.data;
            setAttendances(Array.isArray(attendanceData) ? attendanceData : []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    }, [classId, enrollmentId]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    useEffect(() => {
        const updateViewport = () => setIsMobile(window.innerWidth < 768);
        updateViewport();
        window.addEventListener('resize', updateViewport);
        return () => window.removeEventListener('resize', updateViewport);
    }, []);

    const formatDate = (dateStr: string | null) => {
        if (!dateStr) return '-';
        const d = new Date(dateStr + 'T00:00:00');
        const day = d.getDate().toString().padStart(2, '0');
        const month = (d.getMonth() + 1).toString().padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    };

    const generatePdfBytes = useCallback(async () => {
        if (!studyClass || !enrollment) return null;

        const classType = studyClass.class_type;
        const isShoChuKou = ['shou', 'chuu', 'kou'].includes(classType);
        const isJFT = classType === 'jft';
        const isKaiwa = classType === 'kaiwa';

        const getClassLevelLabel = () => {
            if (classType === 'shou') return { level: '初級', levelId: 'Kelas Dasar (Shou)', chapters: 'Bab 1 – 17' };
            if (classType === 'chuu') return { level: '中級', levelId: 'Kelas Menengah (Chuu)', chapters: 'Bab 18 – 34' };
            if (classType === 'kou') return { level: '上級', levelId: 'Kelas Atas (Kou)', chapters: 'Bab 35 – 50' };
            return { level: '', levelId: classType, chapters: '' };
        };
        const levelInfo = getClassLevelLabel();

        const dailyGrades = grades.filter(g => g.type === 'daily').sort((a, b) => {
            const da = a.date || ''; const db = b.date || '';
            if (da !== db) return da.localeCompare(db);
            return (parseInt(a.chapter) || 0) - (parseInt(b.chapter) || 0);
        });
        const weeklyGrades = grades.filter(g => g.type === 'weekly').sort((a, b) => {
            return (a.date || '').localeCompare(b.date || '');
        });
        const allEntries = [...dailyGrades, ...weeklyGrades].sort((a, b) => {
            return (a.date || '').localeCompare(b.date || '');
        });

        const attendanceStats = {
            Hadir: attendances.filter(a => a.status === 'Hadir').length,
            Sakit: attendances.filter(a => a.status === 'Sakit').length,
            Izin: attendances.filter(a => a.status === 'Izin').length,
            Alpa: attendances.filter(a => a.status === 'Alpa').length,
        };

        let templateFile = '';
        if (isShoChuKou) templateFile = '/template-raport.pdf';
        else if (isJFT) templateFile = '/template-raport-jft.pdf';
        else if (isKaiwa) templateFile = '/template-raport-kaiwa.pdf';

        const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
        const existingPdfBytes = await fetch(templateFile).then(res => res.arrayBuffer());
        const pdfDoc = await PDFDocument.load(existingPdfBytes);
        const page = pdfDoc.getPages()[0];
        const { height } = page.getSize();
        const black = rgb(0, 0, 0);
        let letterColor = rgb(0.8, 0, 0);
        if (isJFT) letterColor = rgb(0, 0, 0.8);
        else if (isKaiwa) letterColor = rgb(0.9, 0.7, 0); // Yellowish

        const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        const examGrade = grades.find(g => g.type === 'level_exam');

        // Fungsi bantu untuk menulis teks ke satu kolom ke bawah
        const tulisKolom = (teks: string | number | undefined | null, x: number, rowIndex: number, startY: number, rowHeight: number, warna = black) => {
            if (teks !== null && teks !== undefined && teks !== '') {
                page.drawText(teks.toString(), { x, y: startY - (rowIndex * rowHeight), size: 9, color: warna });
            }
        };

        // =====================================================================
        // =================== PENGATURAN KELAS SHOU / CHUU / KOU =============
        // =====================================================================
        if (isShoChuKou) {

            // 1. Info Siswa (Kanan Atas)
            const rightX = 686;
            const sizeInfo = 12;
            page.drawText(enrollment.student?.user?.name || '', { x: rightX, y: height - 28, size: sizeInfo, color: black });
            page.drawText(enrollment.student?.nis || '-', { x: rightX, y: height - 56, size: sizeInfo, color: black });
            page.drawText(levelInfo.levelId || '', { x: rightX, y: height - 85.2, size: sizeInfo, color: black });
            page.drawText(studyClass.teacher?.user?.name || '-', { x: rightX, y: height - 113.8, size: sizeInfo, color: black });

            // 2a. Absensi - HADIR
            const hadirX = 268; const hadirY = 80.3;
            page.drawText(attendanceStats.Hadir.toString(), { x: hadirX, y: hadirY, size: 11, color: black });

            // 2b. Absensi - ALPA
            const alpaX = 268; const alpaY = 63;
            page.drawText(attendanceStats.Alpa.toString(), { x: alpaX, y: alpaY, size: 11, color: black });

            // 2c. Absensi - SAKIT
            const sakitX = 268; const sakitY = 45;
            page.drawText(attendanceStats.Sakit.toString(), { x: sakitX, y: sakitY, size: 11, color: black });

            // 2d. Absensi - IZIN
            const izinX = 268; const izinY = 27;
            page.drawText(attendanceStats.Izin.toString(), { x: izinX, y: izinY, size: 11, color: black });

            // 3. Tabel Nilai
            const startY = height - 173; // Posisi Y baris pertama
            const rowHeight = 16; // Jarak antar baris
            const maxGradeRows = 21; // Template memiliki 21 baris nilai

            const xTanggal = 32;
            const xBab = 116.5;
            const xKet = 159;
            const xKotoba = 294;
            const xKanji = 365;
            const xBunpou = 444;
            const xChoukai = 535;
            const xKaiwa = 623;
            const xSikap = 696;
            const xTotal = 755;
            const xGradeLetter = 811;

            const rowCount = Math.min(allEntries.length, maxGradeRows);
            for (let i = 0; i < rowCount; i++) {
                const entry = allEntries[i];
                const weeklyFallback = entry.type === 'weekly' ? '-' : '';
                tulisKolom(formatDate(entry.date), xTanggal, i, startY, rowHeight);
                tulisKolom(entry.chapter, xBab, i, startY, rowHeight);
                tulisKolom(entry.remarks || 'Nilai harian', xKet, i, startY, rowHeight);
                tulisKolom(entry.components?.kotoba ?? weeklyFallback, xKotoba, i, startY, rowHeight);
                tulisKolom(entry.components?.kanji ?? weeklyFallback, xKanji, i, startY, rowHeight);
                tulisKolom(entry.components?.bunpou ?? weeklyFallback, xBunpou, i, startY, rowHeight);
                tulisKolom(entry.components?.choukai ?? weeklyFallback, xChoukai, i, startY, rowHeight);
                tulisKolom(entry.components?.kaiwa ?? weeklyFallback, xKaiwa, i, startY, rowHeight);
                tulisKolom(entry.components?.sikap ?? weeklyFallback, xSikap, i, startY, rowHeight);
                if (entry.score !== null && entry.score !== undefined && entry.score !== '') {
                    tulisKolom(entry.score, xTotal, i, startY, rowHeight);
                }
                if (entry.grade_letter) {
                    tulisKolom(entry.grade_letter, xGradeLetter, i, startY, rowHeight, letterColor);
                }
            }

            // 4a. Ujian Tingkatan - NILAI ANGKA (Bold)
            if (examGrade) {
                const examScoreX = 331; const examScoreY = 50;
                page.drawText(examGrade.score?.toString() || '', { x: examScoreX, y: examScoreY, size: 28, color: black, font: boldFont });
            }

            // 4b. Ujian Tingkatan - KETERANGAN LULUS / TIDAK LULUS (Bold)
            if (examGrade) {
                const ketLulus = examGrade.is_passed === true || examGrade.is_passed === 1 ? 'Lulus'
                    : examGrade.is_passed === false || examGrade.is_passed === 0 ? 'Tidak Lulus'
                        : (examGrade.remarks || '');
                if (ketLulus) {
                    const fontSize = 13;
                    const textWidth = boldFont.widthOfTextAtSize(ketLulus, fontSize);
                    const boxCenterX = 366; // Titik tengah kotak (estimasi dari posisi 'Lulus' sebelumnya di 350)
                    const examKetX = boxCenterX - (textWidth / 2);
                    const examKetY = 30;
                    page.drawText(ketLulus, { x: examKetX, y: examKetY, size: fontSize, color: black, font: boldFont });
                }
            }

            // 5a. Tanda Tangan - NAMA PENGAJAR
            const pengajarName = studyClass.teacher?.user?.name || '';
            const ttdPengajarY = 28;
            if (pengajarName) {
                const normalFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
                const pWidth = normalFont.widthOfTextAtSize(pengajarName, 10);
                const pCenterX = 758; // Titik tengah estimasi untuk area tanda tangan pengajar
                page.drawText(pengajarName, { x: pCenterX - (pWidth / 2), y: ttdPengajarY, size: 10, color: black });
            }

            // 5b. Tanda Tangan - NAMA KEPALA LPK
            const kepalaName = 'Faisal Maulana';
            const ttdKepalaMCIY = 28;
            if (kepalaName) {
                const normalFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
                const kWidth = normalFont.widthOfTextAtSize(kepalaName, 10);
                const kCenterX = 612; // Titik tengah estimasi untuk area tanda tangan kepala LPK
                page.drawText(kepalaName, { x: kCenterX - (kWidth / 2), y: ttdKepalaMCIY, size: 10, color: black });
            }

            // =====================================================================
            // ====================== PENGATURAN KELAS JFT =========================
            // =====================================================================
        } else if (isJFT) {

            // 1. Info Siswa (Kanan Atas) - SESUAIKAN UNTUK TEMPLATE JFT
            const rightX = 685;
            const sizeInfo = 12;
            page.drawText(enrollment.student?.user?.name || '', { x: rightX, y: height - 35.5, size: sizeInfo, color: black });
            page.drawText(enrollment.student?.nis || '-', { x: rightX, y: height - 65, size: sizeInfo, color: black });
            page.drawText('JFT Basic', { x: rightX, y: height - 94, size: sizeInfo, color: black });
            page.drawText(studyClass.teacher?.user?.name || '-', { x: rightX, y: height - 122, size: sizeInfo, color: black });

            // 2a. Absensi - HADIR
            const hadirX = 268; const hadirY = 71.5;
            page.drawText(attendanceStats.Hadir.toString(), { x: hadirX, y: hadirY, size: 11, color: black });

            // 2b. Absensi - ALPA
            const alpaX = 268; const alpaY = 54;
            page.drawText(attendanceStats.Alpa.toString(), { x: alpaX, y: alpaY, size: 11, color: black });

            // 2c. Absensi - SAKIT
            const sakitX = 268; const sakitY = 36;
            page.drawText(attendanceStats.Sakit.toString(), { x: sakitX, y: sakitY, size: 11, color: black });

            // 2d. Absensi - IZIN
            const izinX = 268; const izinY = 19.3;
            page.drawText(attendanceStats.Izin.toString(), { x: izinX, y: izinY, size: 11, color: black });

            // 3. Tabel Nilai JFT
            const startY = height - 181.8; // Posisi Y baris pertama
            const rowHeight = 16; // Jarak antar baris
            const maxGradeRows = 21; // Template memiliki 21 baris nilai

            const xTanggal = 32;
            const xKet = 110;
            const xKotoba = 274;
            const xKanji = 346;
            const xBunpou = 428;
            const xChoukai = 524;
            const xKaiwa = 619;
            const xSikap = 696;
            const xTotal = 755;
            const xGradeLetter = 810;

            const rowCount = Math.min(allEntries.length, maxGradeRows);
            for (let i = 0; i < rowCount; i++) {
                const entry = allEntries[i];
                const weeklyFallback = entry.type === 'weekly' ? '-' : '';
                tulisKolom(formatDate(entry.date), xTanggal, i, startY, rowHeight);
                tulisKolom(entry.remarks || 'Nilai harian', xKet, i, startY, rowHeight);
                tulisKolom(entry.components?.kotoba ?? weeklyFallback, xKotoba, i, startY, rowHeight);
                tulisKolom(entry.components?.kanji ?? weeklyFallback, xKanji, i, startY, rowHeight);
                tulisKolom(entry.components?.bunpou ?? weeklyFallback, xBunpou, i, startY, rowHeight);
                tulisKolom(entry.components?.choukai ?? weeklyFallback, xChoukai, i, startY, rowHeight);
                tulisKolom(entry.components?.kaiwa ?? weeklyFallback, xKaiwa, i, startY, rowHeight);
                tulisKolom(entry.components?.sikap ?? weeklyFallback, xSikap, i, startY, rowHeight);
                if (entry.score !== null && entry.score !== undefined && entry.score !== '') {
                    tulisKolom(entry.score, xTotal, i, startY, rowHeight);
                }
                if (entry.grade_letter) {
                    tulisKolom(entry.grade_letter, xGradeLetter, i, startY, rowHeight, letterColor);
                }
            }

            // 4a. Ujian Tingkatan - NILAI ANGKA (Bold)
            if (examGrade) {
                const examScoreX = 331; const examScoreY = 50;
                page.drawText(examGrade.score?.toString() || '', { x: examScoreX, y: examScoreY, size: 28, color: black, font: boldFont });
            }

            // 4b. Ujian Tingkatan - KETERANGAN LULUS / TIDAK LULUS (Bold)
            if (examGrade) {
                const ketLulus = examGrade.is_passed === true || examGrade.is_passed === 1 ? 'Lulus'
                    : examGrade.is_passed === false || examGrade.is_passed === 0 ? 'Tidak Lulus'
                        : (examGrade.remarks || '');
                if (ketLulus) {
                    const fontSize = 13;
                    const textWidth = boldFont.widthOfTextAtSize(ketLulus, fontSize);
                    const boxCenterX = 373; // Titik tengah kotak
                    const examKetX = boxCenterX - (textWidth / 2);
                    const examKetY = 30;
                    page.drawText(ketLulus, { x: examKetX, y: examKetY, size: fontSize, color: black, font: boldFont });
                }
            }

            // 5a. Tanda Tangan - NAMA PENGAJAR
            const pengajarName = studyClass.teacher?.user?.name || '';
            const ttdPengajarY = 20;
            if (pengajarName) {
                const normalFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
                const pWidth = normalFont.widthOfTextAtSize(pengajarName, 10);
                const pCenterX = 755; // Titik tengah estimasi area tanda tangan pengajar
                page.drawText(pengajarName, { x: pCenterX - (pWidth / 2), y: ttdPengajarY, size: 10, color: black });
            }

            // 5b. Tanda Tangan - NAMA KEPALA LPK
            const kepalaName = 'Faisal Maulana';
            const ttdKepalaMCIY = 20;
            if (kepalaName) {
                const normalFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
                const kWidth = normalFont.widthOfTextAtSize(kepalaName, 10);
                const kCenterX = 612; // Titik tengah estimasi area tanda tangan kepala LPK
                page.drawText(kepalaName, { x: kCenterX - (kWidth / 2), y: ttdKepalaMCIY, size: 10, color: black });
            }

            // =====================================================================
            // ====================== PENGATURAN KELAS KAIWA ========================
            // =====================================================================
        } else if (isKaiwa) {

            // 1. Info Siswa (Kanan Atas) - SESUAIKAN UNTUK TEMPLATE KAIWA
            const rightX = 685;
            const sizeInfo = 12;
            page.drawText(enrollment.student?.user?.name || '', { x: rightX, y: height - 35, size: sizeInfo, color: black });
            page.drawText(enrollment.student?.nis || '-', { x: rightX, y: height - 65, size: sizeInfo, color: black });
            page.drawText('Kaiwa (percakapan)', { x: rightX, y: height - 95, size: sizeInfo, color: black });
            page.drawText(studyClass.teacher?.user?.name || '-', { x: rightX, y: height - 123, size: sizeInfo, color: black });

            // 2a. Absensi - HADIR
            const hadirX = 268; const hadirY = 71;
            page.drawText(attendanceStats.Hadir.toString(), { x: hadirX, y: hadirY, size: 11, color: black });

            // 2b. Absensi - ALPA
            const alpaX = 268; const alpaY = 53;
            page.drawText(attendanceStats.Alpa.toString(), { x: alpaX, y: alpaY, size: 11, color: black });

            // 2c. Absensi - SAKIT
            const sakitX = 268; const sakitY = 35.5;
            page.drawText(attendanceStats.Sakit.toString(), { x: sakitX, y: sakitY, size: 11, color: black });

            // 2d. Absensi - IZIN
            const izinX = 268; const izinY = 18;
            page.drawText(attendanceStats.Izin.toString(), { x: izinX, y: izinY, size: 11, color: black });

            // 3. Tabel Nilai Kaiwa
            const startY = height - 183; // Posisi Y baris pertama (diukur dari template PNG)
            const rowHeight = 15.9; // Jarak antar baris (14.41pt baris + 1.48pt border = 15.89pt)
            const maxGradeRows = 21; // Template memiliki 21 baris nilai

            const xTanggal = 32.5;
            const xKet = 112;
            const xPerkenalan = 310;
            const xKarangan = 453;
            const xPercakapan = 595;
            const xSikap = 695;
            const xTotal = 755;
            const xGradeLetter = 810;

            const rowCount = Math.min(allEntries.length, maxGradeRows);
            for (let i = 0; i < rowCount; i++) {
                const entry = allEntries[i];
                const weeklyFallback = entry.type === 'weekly' ? '-' : '';
                tulisKolom(formatDate(entry.date), xTanggal, i, startY, rowHeight);
                tulisKolom(entry.remarks || 'Nilai harian', xKet, i, startY, rowHeight);
                tulisKolom(entry.components?.jikoshoukai ?? weeklyFallback, xPerkenalan, i, startY, rowHeight);
                tulisKolom(entry.components?.sakubun ?? weeklyFallback, xKarangan, i, startY, rowHeight);
                tulisKolom(entry.components?.kaiwa ?? weeklyFallback, xPercakapan, i, startY, rowHeight);
                tulisKolom(entry.components?.sikap ?? weeklyFallback, xSikap, i, startY, rowHeight);
                tulisKolom(entry.score ?? '-', xTotal, i, startY, rowHeight);
                if (entry.grade_letter) {
                    tulisKolom(entry.grade_letter, xGradeLetter, i, startY, rowHeight, letterColor);
                }
            }

            // 5a. Tanda Tangan - NAMA PENGAJAR
            const ttdPengajarX = 735; const ttdPengajarY = 21;
            page.drawText(studyClass.teacher?.user?.name || '', { x: ttdPengajarX, y: ttdPengajarY, size: 10, color: black });

            // 5b. Tanda Tangan - NAMA KEPALA LPK
            const ttdKepalaMCIX = 574; const ttdKepalaMCIY = 21;
            page.drawText('Faisal Maulana', { x: ttdKepalaMCIX, y: ttdKepalaMCIY, size: 10, color: black });
        }

        return await pdfDoc.save();
    }, [studyClass, enrollment, grades, attendances]);

    useEffect(() => {
        let active = true;
        let objectUrl = '';

        if (isMobile === false && !loading && studyClass && enrollment) {
            generatePdfBytes().then(bytes => {
                if (!active || !bytes) return;
                const blob = new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' });
                objectUrl = window.URL.createObjectURL(blob);
                setPdfPreviewUrl(objectUrl);
            }).catch(err => {
                console.error('Error rendering preview PDF', err);
            });
        }

        return () => {
            active = false;
            if (objectUrl) window.URL.revokeObjectURL(objectUrl);
        };
    }, [isMobile, loading, studyClass, enrollment, generatePdfBytes]);

    const handleDownload = async () => {
        setDownloading(true);
        try {
            let url = pdfPreviewUrl;
            if (!url) {
                const bytes = await generatePdfBytes();
                if (!bytes) return;
                const blob = new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' });
                url = window.URL.createObjectURL(blob);
            }
            const a = document.createElement('a');
            a.href = url;
            a.download = `Raport_${enrollment?.student?.user?.name || 'Siswa'}.pdf`;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (url !== pdfPreviewUrl) {
                window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
            }
        } catch (err) {
            console.error('Error downloading raport PDF', err);
            toast.error('PDF tidak dapat dibuat. Silakan coba lagi.');
        } finally {
            setDownloading(false);
        }
    };

    const handlePublishRaport = async () => {
        setPublishing(true);
        const isPublished = !!enrollment?.raport_published_at;
        const toastId = toast.loading(isPublished ? 'Membatalkan publikasi...' : 'Menerbitkan raport...');
        try {
            const res = await axios.post(`/api/enrollments/${enrollmentId}/publish-raport`);
            setEnrollment((prev: any) => ({
                ...prev,
                raport_published_at: res.data.published ? new Date().toISOString() : null,
            }));
            toast.success(res.data.message, { id: toastId });
        } catch {
            toast.error('Gagal mengubah status raport', { id: toastId });
        } finally {
            setPublishing(false);
        }
    };

    if (loading) return <div className="p-8 text-center">Memuat Raport...</div>;
    if (!studyClass || !enrollment) return <div className="p-8 text-center text-red-500">Data tidak ditemukan.</div>;

    // Siswa hanya bisa lihat jika sudah dipublish
    if (isSiswa && !enrollment.raport_published_at) {
        return (
            <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50 dark:bg-gray-900 p-8">
                <Lock className="w-16 h-16 text-gray-300 mb-4" />
                <h2 className="text-xl font-bold text-gray-700 dark:text-gray-300 mb-2">Raport Belum Tersedia</h2>
                <p className="text-gray-500 dark:text-gray-400 text-center max-w-sm">Raport kamu belum diterbitkan oleh Sensei. Silakan tunggu notifikasi dari Sensei.</p>
            </div>
        );
    }

    const reportGrades = grades
        .filter((grade: any) => grade.type === 'daily' || grade.type === 'weekly')
        .sort((a: any, b: any) => {
            const dateOrder = (a.date || '').localeCompare(b.date || '');
            return dateOrder || (parseInt(a.chapter, 10) || 0) - (parseInt(b.chapter, 10) || 0);
        });
    const examGrade = grades.find((grade: any) => grade.type === 'level_exam');
    const attendanceStats = {
        Hadir: attendances.filter((attendance: any) => attendance.status === 'Hadir').length,
        Sakit: attendances.filter((attendance: any) => attendance.status === 'Sakit').length,
        Izin: attendances.filter((attendance: any) => attendance.status === 'Izin').length,
        Alpa: attendances.filter((attendance: any) => attendance.status === 'Alpa').length,
    };

    return (
        <div className="bg-gray-100 min-h-screen py-4 sm:py-8">
            <div className="max-w-[297mm] mx-auto mb-4 flex justify-between px-3 sm:px-4 flex-wrap gap-2">
                <Button variant="outline" onClick={() => router.back()}><ArrowLeft className="w-4 h-4 mr-2" /> Kembali</Button>
                <div className="flex items-center gap-2">
                    {/* Tombol Terbitkan Raport - hanya untuk Sensei */}
                    {isSensei && (
                        <Button
                            onClick={handlePublishRaport}
                            disabled={publishing}
                            variant={enrollment?.raport_published_at ? 'outline' : 'default'}
                            className={enrollment?.raport_published_at
                                ? 'border-emerald-500 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'}
                        >
                            {publishing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> :
                                enrollment?.raport_published_at
                                    ? <><CheckCircle2 className="w-4 h-4 mr-2" /> Diterbitkan — Batalkan</>
                                    : <><Send className="w-4 h-4 mr-2" /> Terbitkan ke Siswa</>}
                        </Button>
                    )}
                    <Button onClick={handleDownload} disabled={downloading || (isMobile === false && !pdfPreviewUrl)} className="bg-red-700 hover:bg-red-800 text-white">
                        {downloading || (isMobile === false && !pdfPreviewUrl)
                            ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Membuat PDF...</>
                            : <><Download className="w-4 h-4 mr-2" /> Download PDF</>}
                    </Button>
                </div>
            </div>

            {isMobile ? (
                <section className="mx-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:mx-auto sm:max-w-xl">
                    <header className="border-b pb-4">
                        <h1 className="text-lg font-bold text-gray-900">Rapor Hasil Belajar</h1>
                        <dl className="mt-3 grid grid-cols-1 gap-1 text-sm text-gray-600">
                            <div><dt className="inline font-medium">Nama siswa: </dt><dd className="inline">{enrollment.student?.user?.name || '-'}</dd></div>
                            <div><dt className="inline font-medium">NIS: </dt><dd className="inline">{enrollment.student?.nis || '-'}</dd></div>
                            <div><dt className="inline font-medium">Kelas: </dt><dd className="inline">{studyClass.name}</dd></div>
                            <div><dt className="inline font-medium">Pengajar: </dt><dd className="inline">{studyClass.teacher?.user?.name || '-'}</dd></div>
                        </dl>
                    </header>

                    <div className="grid grid-cols-4 gap-2 border-b py-4 text-center text-xs">
                        {Object.entries(attendanceStats).map(([status, count]) => (
                            <div key={status} className="rounded-lg bg-gray-50 p-2">
                                <div className="font-semibold text-gray-500">{status}</div>
                                <div className="mt-1 text-base font-bold text-gray-900">{count}</div>
                            </div>
                        ))}
                    </div>

                    {examGrade && (
                        <div className="border-b py-4">
                            <h2 className="font-semibold text-gray-900">Ujian Tingkatan</h2>
                            <p className="mt-1 text-sm text-gray-600">
                                Nilai: <strong>{examGrade.score ?? '-'}</strong>
                                {examGrade.is_passed != null && ` · ${examGrade.is_passed ? 'Lulus' : 'Tidak Lulus'}`}
                            </p>
                        </div>
                    )}

                    <div className="space-y-3 pt-4">
                        <h2 className="font-semibold text-gray-900">Nilai Harian dan Evaluasi</h2>
                        {reportGrades.length === 0 ? (
                            <p className="rounded-lg bg-gray-50 p-4 text-center text-sm text-gray-500">Belum ada nilai untuk kelas ini.</p>
                        ) : reportGrades.map((grade: any) => (
                            <article key={grade.id} className="rounded-lg border border-gray-200 p-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <h3 className="font-medium text-gray-900">
                                            {grade.type === 'weekly' ? 'Evaluasi Mingguan' : 'Penilaian Harian'}
                                            {grade.chapter ? ` · Bab ${grade.chapter}` : ''}
                                        </h3>
                                        <p className="mt-1 text-xs text-gray-500">{formatDate(grade.date)} · {grade.remarks || '-'}</p>
                                    </div>
                                    <div className="shrink-0 text-right">
                                        <div className="font-bold text-gray-900">{grade.score ?? '-'}</div>
                                        {grade.grade_letter && <div className="text-xs font-semibold text-red-700">{grade.grade_letter}</div>}
                                    </div>
                                </div>
                                {grade.components && (
                                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                                        {Object.entries(grade.components).map(([key, value]) => (
                                            <div key={key} className="flex justify-between gap-2 rounded bg-gray-50 px-2 py-1">
                                                <dt className="capitalize text-gray-500">{key.replace(/_/g, ' ')}</dt>
                                                <dd className="font-medium text-gray-800">{String(value)}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                )}
                            </article>
                        ))}
                    </div>

                    <p className="mt-4 text-xs text-gray-500">Nilai huruf: A (90–100), B (80–89), C (70–79), D (&lt;70).</p>
                </section>
            ) : (
                <div className="max-w-[297mm] mx-auto bg-white shadow-xl min-h-[210mm] relative flex items-center justify-center overflow-hidden border border-gray-300">
                    {pdfPreviewUrl ? (
                        <iframe title="Pratinjau rapor" src={`${pdfPreviewUrl}#view=FitH&toolbar=0&navpanes=0`} className="absolute inset-0 w-full h-full border-none" />
                    ) : (
                        <div className="flex flex-col items-center text-gray-500 dark:text-gray-400">
                            <Loader2 className="w-10 h-10 animate-spin mb-2" />
                            <span>Membangun Preview PDF...</span>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
