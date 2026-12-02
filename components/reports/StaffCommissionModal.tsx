
import React, { useState, useEffect, useMemo } from 'react';
import { commissionService } from '../../services/commissionService';
import { compareVietnameseName } from '../../utils/nameSort';
import { StaffCommissionResult, ProductionTierSummary, ProductionTierAdjustment } from '../../types';

interface DetailItem {
    order_code: string;
    stage: string;
    started_at: string;
    finished_at: string;
    score: number;
    participant_count: number;
    process_comm: number;
    stage_comm: number;
    total_comm: number;
}

interface Props {
    isOpen: boolean;
    onClose: () => void;
    currentUserRole?: string;
    currentUserName?: string;
}

const STAGE_NAMES: Record<string, string> = {
    'Moi': 'Mới tạo',
    'TiepNhan': 'Tiếp nhận',
    'NhanFile': 'Nhận File',
    'XuLyFile': 'Xử lý File',
    'BinhFile': 'Bình File',
    'In': 'In ấn',
    'ThanhPham': 'Thành phẩm',
    'DongGoi': 'Đóng gói',
    'ChoGiaoHang': 'Chờ giao hàng',
    'GiaoHang': 'Giao hàng',
    'HoanThanh': 'Hoàn thành',
    'ThietKe': 'Thiết kế',
    'InKhoLon': 'In khổ lớn',
    'BeDemi': 'Bế Demi',
    'GiaCongNgoai': 'Gia công ngoài',
    'EpKim': 'Ép kim',
    'CanMang': 'Cán màng'
};

import { StageCommissionConfig } from './StageCommissionConfig'; // Import Config Component
import { DefectDeductionTab } from './DefectDeductionTab';
import { resolveCommissionScope } from '../../utils/commissionAccess';

const StaffCommissionModal: React.FC<Props> = ({ isOpen, onClose, currentUserRole, currentUserName }) => {
    const [activeTab, setActiveTab] = useState<'report' | 'config' | 'deduction'>('report'); // Tab State
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
    const [results, setResults] = useState<StaffCommissionResult[]>([]);
    // Tháng/năm ứng với `results` đang hiển thị — tab Trừ sai hỏng cần biết để
    // chỉ tính phần chia khi đúng tháng đó
    const [resultsMonth, setResultsMonth] = useState(0);
    const [resultsYear, setResultsYear] = useState(0);
    const [tierSummary, setTierSummary] = useState<ProductionTierSummary | null>(null);
    // Tháng này đang lấy mốc riêng hay mượn mốc chung
    const [tierSource, setTierSource] = useState<'month' | 'global' | 'none'>('month');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Hệ số riêng từng người (setup_production_tier_override.sql). `shown` là khoảng ngày của
    // báo cáo ĐANG HIỂN THỊ; tháng áp dụng lấy theo "Từ ngày", đúng như CSDL tính.
    const [adjustments, setAdjustments] = useState<ProductionTierAdjustment[]>([]);
    const [shown, setShown] = useState<{ start: string; end: string; month: number; year: number } | null>(null);
    const [tierOptions, setTierOptions] = useState<number[]>([]);
    const [companyPct, setCompanyPct] = useState(0);
    const [editingName, setEditingName] = useState<string | null>(null);
    const [draftPct, setDraftPct] = useState('');   // '' = theo KPI
    const [draftNote, setDraftNote] = useState('');
    const [saving, setSaving] = useState(false);

    // Helper to update dates from Month/Year selection
    const toLocalISO = (d: Date) => {
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const updateDatesFromMonthYear = (month: number, year: number) => {
        const firstDay = new Date(year, month - 1, 1);
        const lastDay = new Date(year, month, 0);
        setStartDate(toLocalISO(firstDay));
        setEndDate(toLocalISO(lastDay));
    };

    // Expansion State
    const [expandedUser, setExpandedUser] = useState<string | null>(null);
    const [details, setDetails] = useState<DetailItem[]>([]);
    const [loadingDetails, setLoadingDetails] = useState(false);

    // Props from parent: currentUserRole, currentUserName
    // Quyền xem thưởng của người khác — quyết định tập trung ở utils/commissionAccess
    const scope = resolveCommissionScope(currentUserRole, currentUserName);
    // Only Admin can configure
    const canConfigure = currentUserRole === 'Admin' || currentUserRole === 'KeToan';
    // Khoản trừ sai hỏng: CHỈ Admin, không gồm Kế toán lẫn Quản lý sản xuất
    const isSuperAdmin = currentUserRole === 'Admin';

    // Xếp theo TÊN GỌI (chữ cuối) theo quy ước Việt Nam. Sắp trên bản sao để
    // `results` gốc giữ nguyên cho dòng Tổng cộng và tab Trừ sai hỏng.
    const sortedResults = useMemo(
        () => [...results].sort((a, b) => compareVietnameseName(a.participant_name, b.participant_name)),
        [results]
    );

    useEffect(() => {
        if (isOpen) {
            const date = new Date();
            const currentMonth = date.getMonth() + 1;
            const currentYear = date.getFullYear();

            setSelectedMonth(currentMonth);
            setSelectedYear(currentYear);
            updateDatesFromMonthYear(currentMonth, currentYear);

            setResults([]);
            setAdjustments([]);
            setShown(null);
            setEditingName(null);
            setError(null);
            setExpandedUser(null);
            setDetails([]);
            setActiveTab('report');
        }
    }, [isOpen]);

    const handleCalculate = async (
        from = startDate,
        to = endDate,
        month = selectedMonth,
        year = selectedYear
    ) => {
        // Không xác định được xem thưởng của ai thì TỪ CHỐI, không gọi API.
        // Nếu gọi với tên rỗng, phía CSDL hiểu là "lấy tất cả mọi người".
        if (scope.blocked) {
            setResults([]);
            setError(scope.reason || 'Bạn không có quyền xem báo cáo này.');
            return;
        }

        setLoading(true);
        setError(null);
        setEditingName(null);
        try {
            const [startYear, startMonth] = from.split('-').map(Number);
            const [data, summary, source, adjusted] = await Promise.all([
                commissionService.calculateStaffCommission(from, to, scope.filterName),
                commissionService.getProductionCommissionSummary(month, year),
                commissionService.getProductionTierSource(month, year),
                commissionService.getProductionTierAdjustments(startMonth, startYear)
            ]);
            // Mốc được chọn phải là mốc của tháng áp dụng, có thể khác ô Tháng/Năm nếu sửa ngày tay
            const periodSummary = startMonth === month && startYear === year
                ? summary
                : await commissionService.getProductionCommissionSummary(startMonth, startYear);

            setResults(data);
            setResultsMonth(month);
            setResultsYear(year);
            setTierSummary(summary);
            setTierSource(source);
            setAdjustments(adjusted);
            setShown({ start: from, end: to, month: startMonth, year: startYear });
            setTierOptions(
                Array.from(new Set((periodSummary?.all_tiers || []).map(t => Number(t.rate))))
                    .sort((a, b) => a - b)
            );
            setCompanyPct(Number(periodSummary?.current_tier_pct || 0));
        } catch (err: any) {
            setError(err.message || 'Lỗi khi tính toán.');
        } finally {
            setLoading(false);
        }
    };

    // Báo cáo gộp theo TÊN, nên tra người theo tên. Trùng tên thì không cho sửa
    // (không biết chắc đang chỉnh cho ai).
    const findAdjustment = (name: string): { person: ProductionTierAdjustment | null; duplicated: boolean } => {
        const same = adjustments.filter(a => a.full_name === name);
        const active = same.filter(a => !a.is_deleted);
        const list = active.length > 0 ? active : same;
        return { person: list.length === 1 ? list[0] : null, duplicated: list.length > 1 };
    };

    const openEditor = (person: ProductionTierAdjustment) => {
        if (editingName === person.full_name) {
            setEditingName(null);
            return;
        }
        setEditingName(person.full_name);
        setDraftPct(person.override_pct != null ? String(Number(person.override_pct)) : '');
        setDraftNote(person.note || '');
    };

    const saveOverride = async (person: ProductionTierAdjustment) => {
        if (!shown) return;
        setSaving(true);
        try {
            await commissionService.setProductionTierOverride(
                person.user_id,
                shown.month,
                shown.year,
                draftPct === '' ? null : Number(draftPct),
                draftNote.trim()
            );
            // Số của người này đổi (và có thể cả phần chia trừ sai hỏng) -> tính lại, đóng chi tiết cũ
            setExpandedUser(null);
            setDetails([]);
            await handleCalculate(shown.start, shown.end, resultsMonth, resultsYear);
        } catch (err: any) {
            alert('Không lưu được hệ số: ' + (err.message || err));
        } finally {
            setSaving(false);
        }
    };

    const handleExpand = async (userName: string) => {
        if (expandedUser === userName) {
            setExpandedUser(null);
            setDetails([]);
            return;
        }

        // Không được xem của người khác thì không bung chi tiết của họ
        if (!scope.canViewAll && userName !== scope.filterName) return;

        setExpandedUser(userName);
        setLoadingDetails(true);
        try {
            const data = await commissionService.getStaffActivityDetails(startDate, endDate, userName);
            setDetails(data);
        } catch (err) {
            console.error("Error loading details:", err);
            setDetails([]);
        } finally {
            setLoadingDetails(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl p-6 relative max-h-[90vh] overflow-y-auto">
                <button
                    onClick={onClose}
                    className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
                >
                    <i className="fa-solid fa-times text-xl"></i>
                </button>

                <h2 className="text-xl font-bold mb-4 text-purple-700 flex items-center justify-between">
                    <span>
                        <i className="fa-solid fa-gift mr-2"></i>
                        Thưởng Hoa Hồng Sản Xuất
                    </span>
                </h2>

                {/* Tabs */}
                {canConfigure && (
                    <div className="flex border-b border-gray-200 mb-4">
                        <button
                            className={`py-2 px-4 font-medium text-sm border-b-2 transition-colors ${activeTab === 'report' ? 'border-purple-600 text-purple-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                            onClick={() => setActiveTab('report')}
                        >
                            Báo cáo
                        </button>
                        <button
                            className={`py-2 px-4 font-medium text-sm border-b-2 transition-colors ${activeTab === 'config' ? 'border-purple-600 text-purple-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                            onClick={() => setActiveTab('config')}
                        >
                            Cấu hình
                        </button>
                        {/* Chỉ Admin — Kế toán và Quản lý SX không thấy tab này */}
                        {isSuperAdmin && (
                            <button
                                className={`py-2 px-4 font-medium text-sm border-b-2 transition-colors ${activeTab === 'deduction' ? 'border-purple-600 text-purple-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                                onClick={() => setActiveTab('deduction')}
                            >
                                <i className="fa-solid fa-lock text-[10px] mr-1"></i>
                                Trừ sai hỏng
                            </button>
                        )}
                    </div>
                )}

                {/* Tab Content: CONFIG */}
                {activeTab === 'config' && (
                    <StageCommissionConfig />
                )}

                {/* Tab Content: TRỪ SAI HỎNG (chỉ Admin) */}
                {activeTab === 'deduction' && isSuperAdmin && (
                    <DefectDeductionTab
                        defaultMonth={selectedMonth}
                        defaultYear={selectedYear}
                        results={results}
                        resultsMonth={resultsMonth}
                        resultsYear={resultsYear}
                    />
                )}

                {/* Tab Content: REPORT */}
                {activeTab === 'report' && (
                    <>
                        <div className="flex flex-wrap gap-4 mb-6 items-end border-b pb-4">
                            {/* Month/Year Quick Select */}
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Tháng</label>
                                <select
                                    value={selectedMonth}
                                    onChange={e => {
                                        const m = parseInt(e.target.value);
                                        setSelectedMonth(m);
                                        updateDatesFromMonthYear(m, selectedYear);
                                    }}
                                    className="px-3 py-2 border rounded-md focus:ring-purple-500 focus:border-purple-500 bg-white"
                                >
                                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => (
                                        <option key={m} value={m}>Tháng {m}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Năm</label>
                                <select
                                    value={selectedYear}
                                    onChange={e => {
                                        const y = parseInt(e.target.value);
                                        setSelectedYear(y);
                                        updateDatesFromMonthYear(selectedMonth, y);
                                    }}
                                    className="px-3 py-2 border rounded-md focus:ring-purple-500 focus:border-purple-500 bg-white"
                                >
                                    {[2024, 2025, 2026, 2027, 2028, 2029, 2030].map(y => (
                                        <option key={y} value={y}>{y}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Từ ngày</label>
                                <input
                                    type="date"
                                    value={startDate}
                                    onChange={e => setStartDate(e.target.value)}
                                    className="px-3 py-2 border rounded-md focus:ring-purple-500 focus:border-purple-500"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Đến ngày</label>
                                <input
                                    type="date"
                                    value={endDate}
                                    onChange={e => setEndDate(e.target.value)}
                                    className="px-3 py-2 border rounded-md focus:ring-purple-500 focus:border-purple-500"
                                />
                            </div>
                            <button
                                onClick={() => handleCalculate()}
                                disabled={loading}
                                className={`px-4 py-2 rounded-md text-white font-medium ${loading ? 'bg-gray-400' : 'bg-purple-600 hover:bg-purple-700'
                                    }`}
                            >
                                {loading ? <i className="fa-solid fa-spinner fa-spin"></i> : <><i className="fa-solid fa-calculator mr-1"></i> Tính toán</>}
                            </button>
                        </div>

                        {error && (
                            <div className="mb-4 p-3 bg-red-100 text-red-700 rounded text-sm">
                                {error}
                            </div>
                        )}

                        {/* Production Tier Banner */}
                        {tierSummary && results.length > 0 && (
                            <div className="mb-4 rounded-lg border-2 border-purple-200 bg-purple-50 overflow-hidden">
                                {/* Header: Revenue & Current Tier */}
                                <div className={`p-3 flex items-center justify-between ${
                                    tierSummary.current_tier_pct >= 150 ? 'bg-green-50 border-b border-green-200 text-green-700' :
                                    tierSummary.current_tier_pct >= 100 ? 'bg-blue-50 border-b border-blue-200 text-blue-700' :
                                    tierSummary.current_tier_pct >= 70 ? 'bg-orange-50 border-b border-orange-200 text-orange-700' :
                                    'bg-red-50 border-b border-red-200 text-red-700'
                                }`}>
                                    <div className="flex items-center gap-3">
                                        <i className="fa-solid fa-chart-line text-lg"></i>
                                        <div>
                                            <p className="text-sm font-medium">
                                                Doanh số đơn hoàn thành tháng {selectedMonth}: <strong>{(tierSummary.total_revenue / 1000000).toFixed(0)} triệu</strong> (chưa VAT)
                                            </p>
                                            {tierSummary.next_tier_threshold && (
                                                <p className="text-xs opacity-75 mt-0.5">
                                                    Mốc tiếp: {(tierSummary.next_tier_threshold / 1000000).toFixed(0)} triệu → {tierSummary.next_tier_pct}%
                                                    {' '}(còn thiếu {((tierSummary.next_tier_threshold - tierSummary.total_revenue) / 1000000).toFixed(0)} triệu)
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <span className="text-2xl font-bold">×{tierSummary.current_tier_pct}%</span>
                                        {tierSummary.current_tier_pct === 0 && (
                                            <p className="text-xs font-medium">Chưa đạt mốc</p>
                                        )}
                                        {/* Tháng này lấy mốc từ đâu — chỉ báo khi KHÔNG phải mốc riêng */}
                                        {tierSource === 'global' && (
                                            <p className="text-[11px] mt-1 px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-800 border border-yellow-300 inline-block">
                                                <i className="fa-solid fa-globe mr-1"></i>Đang mượn mốc chung
                                            </p>
                                        )}
                                        {tierSource === 'none' && (
                                            <p className="text-[11px] mt-1 px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300 inline-block">
                                                <i className="fa-solid fa-circle-exclamation mr-1"></i>Chưa cấu hình mốc
                                            </p>
                                        )}
                                    </div>
                                </div>
                                {/* All Tiers */}
                                {tierSummary.all_tiers && tierSummary.all_tiers.length > 0 && (() => {
                                    // Mốc áp dụng = mốc CAO NHẤT đã vượt qua (khớp get_production_tier_rate).
                                    // Không dùng tier.max để chặn trên: cấu hình có khoảng trống thì
                                    // sẽ không mốc nào sáng, trong khi thưởng vẫn được tính.
                                    const sorted = [...tierSummary.all_tiers].sort((a: any, b: any) => a.min - b.min);
                                    const activeMin = Math.max(
                                        ...sorted.filter((t: any) => tierSummary.total_revenue >= t.min).map((t: any) => t.min),
                                        -1
                                    );
                                    const lowestMin = sorted[0].min;
                                    return (
                                    <div className="px-3 py-2">
                                        <p className="text-xs font-bold text-purple-700 mb-1.5">Các mốc thưởng hoa hồng sản xuất:</p>
                                        <div className="flex flex-wrap gap-2">
                                            {/* Vùng "chưa đạt" chỉ tồn tại khi mốc thấp nhất > 0 */}
                                            {lowestMin > 0 && (
                                            <span className={`text-xs px-2 py-1 rounded-full border ${
                                                tierSummary.total_revenue < lowestMin
                                                    ? 'bg-red-100 border-red-300 text-red-700 font-bold ring-2 ring-red-300'
                                                    : 'bg-gray-100 border-gray-200 text-gray-500'
                                            }`}>
                                                &lt;{(lowestMin / 1000000).toFixed(0)}tr: 0%
                                            </span>
                                            )}
                                            {sorted.map((tier: any, idx: number) => {
                                                const isActive = tier.min === activeMin;
                                                // Trần thật của mốc = "Từ" của mốc kế tiếp, không phải tier.max
                                                const nextMin = sorted[idx + 1]?.min ?? null;
                                                const maxLabel = nextMin !== null ? `${(nextMin / 1000000).toFixed(0)}tr` : '∞';
                                                return (
                                                    <span key={idx} className={`text-xs px-2 py-1 rounded-full border ${
                                                        isActive
                                                            ? tier.rate >= 150 ? 'bg-green-100 border-green-300 text-green-700 font-bold ring-2 ring-green-300'
                                                            : tier.rate >= 100 ? 'bg-blue-100 border-blue-300 text-blue-700 font-bold ring-2 ring-blue-300'
                                                            : 'bg-orange-100 border-orange-300 text-orange-700 font-bold ring-2 ring-orange-300'
                                                            : 'bg-gray-100 border-gray-200 text-gray-500'
                                                    }`}>
                                                        {(tier.min / 1000000).toFixed(0)}tr - {maxLabel}: {tier.rate}%
                                                        {isActive && ' ✓'}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    );
                                })()}
                            </div>
                        )}

                        <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200">
                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Tên NV</th>
                                        <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Thưởng CV Chính</th>
                                        <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Thưởng CV Phụ</th>
                                        <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Hệ số</th>
                                        {isSuperAdmin && (
                                            <th className="px-6 py-3 text-right text-xs font-medium text-red-600 uppercase tracking-wider">Trừ sai hỏng</th>
                                        )}
                                        <th className="px-6 py-3 text-right text-xs font-bold text-gray-700 uppercase tracking-wider">Tổng Thưởng</th>
                                    </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-gray-200">
                                    {sortedResults.length > 0 ? (
                                        sortedResults.map((item, index) => {
                                            const { person, duplicated } = findAdjustment(item.participant_name);
                                            const isOverridden = person?.override_pct != null;
                                            const isFixedManager = person?.manager_floor_pct != null;
                                            // Quản lý SX dùng mức cố định, không chỉnh tay (CSDL cũng chặn)
                                            const canEdit = isSuperAdmin && !!person && person.user_role !== 'QuanLySanXuat';

                                            return (
                                            <React.Fragment key={index}>
                                                <tr
                                                    className={`hover:bg-gray-50 cursor-pointer transition-colors ${expandedUser === item.participant_name ? 'bg-purple-50' : ''}`}
                                                    onClick={() => handleExpand(item.participant_name)}
                                                >
                                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 flex items-center gap-2">
                                                        <i className={`fa-solid fa-chevron-${expandedUser === item.participant_name ? 'down' : 'right'} text-gray-400 text-xs`}></i>
                                                        {item.participant_name}
                                                    </td>
                                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-gray-500">{item.main_task_comm?.toLocaleString('vi-VN')} đ</td>
                                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-blue-600">{item.sub_task_comm?.toLocaleString('vi-VN')} đ</td>
                                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-center">
                                                        {item.tier_percentage != null ? (
                                                            <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-bold ${
                                                                item.tier_percentage >= 150 ? 'bg-green-100 text-green-700' :
                                                                item.tier_percentage >= 100 ? 'bg-blue-100 text-blue-700' :
                                                                item.tier_percentage >= 70 ? 'bg-orange-100 text-orange-700' :
                                                                'bg-red-100 text-red-700'
                                                            }`}>
                                                                ×{item.tier_percentage}%
                                                            </span>
                                                        ) : (
                                                            <span className="text-xs text-gray-400">—</span>
                                                        )}
                                                        {canEdit && (
                                                            <button
                                                                type="button"
                                                                onClick={e => { e.stopPropagation(); openEditor(person!); }}
                                                                className="ml-2 text-gray-400 hover:text-purple-700"
                                                                title="Chọn mốc thưởng riêng cho tháng này"
                                                            >
                                                                <i className="fa-solid fa-pen text-xs"></i>
                                                            </button>
                                                        )}
                                                        {isSuperAdmin && duplicated && (
                                                            <i className="fa-solid fa-triangle-exclamation ml-2 text-amber-500 text-xs"
                                                                title="Có nhiều tài khoản trùng tên này nên không chỉnh được. Đổi tên cho khác nhau trong Quản lý Nhân viên."></i>
                                                        )}
                                                        {isOverridden && (
                                                            <div className="text-[10px] font-bold text-indigo-600 mt-0.5" title={person?.note || undefined}>
                                                                Admin chỉnh
                                                            </div>
                                                        )}
                                                        {isFixedManager && (
                                                            <div className="text-[10px] font-bold text-teal-600 mt-0.5"
                                                                title={`Quản lý sản xuất: tối thiểu ${Number(person!.manager_floor_pct)}%, công ty đạt mốc cao hơn thì theo mốc`}>
                                                                Cố định QLSX
                                                            </div>
                                                        )}
                                                    </td>
                                                    {isSuperAdmin && (
                                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-right">
                                                            {(item.deduction_amount || 0) > 0
                                                                ? <span className="text-red-600 font-medium">-{(item.deduction_amount || 0).toLocaleString('vi-VN')} đ</span>
                                                                : <span className="text-gray-300">—</span>}
                                                        </td>
                                                    )}
                                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-purple-700 font-bold">{(item.total_comm || 0).toLocaleString('vi-VN')} đ</td>
                                                </tr>
                                                {canEdit && editingName === item.participant_name && shown && (
                                                    <tr>
                                                        <td colSpan={isSuperAdmin ? 6 : 5} className="px-6 py-3 bg-indigo-50 border-b border-indigo-100">
                                                            <div className="flex flex-wrap items-end gap-3 text-sm">
                                                                <label>
                                                                    <span className="block text-xs font-medium text-gray-600 mb-1">
                                                                        Hệ số của {item.participant_name}, tháng {shown.month}/{shown.year}
                                                                    </span>
                                                                    <select
                                                                        value={draftPct}
                                                                        onChange={e => setDraftPct(e.target.value)}
                                                                        className="border rounded px-2 py-1.5 bg-white"
                                                                    >
                                                                        <option value="">Theo KPI (công ty: {companyPct}%)</option>
                                                                        {tierOptions.map(rate => (
                                                                            <option key={rate} value={String(rate)}>Mốc {rate}%</option>
                                                                        ))}
                                                                        {/* Mốc đã chọn trước đây nhưng bảng mốc của tháng đã sửa */}
                                                                        {draftPct !== '' && !tierOptions.includes(Number(draftPct)) && (
                                                                            <option value={draftPct} disabled>{draftPct}% (không còn trong bảng mốc)</option>
                                                                        )}
                                                                    </select>
                                                                </label>
                                                                <label className="flex-1 min-w-[180px]">
                                                                    <span className="block text-xs font-medium text-gray-600 mb-1">Ghi chú (không bắt buộc)</span>
                                                                    <input
                                                                        type="text"
                                                                        value={draftNote}
                                                                        onChange={e => setDraftNote(e.target.value)}
                                                                        disabled={draftPct === ''}
                                                                        placeholder="Lý do chỉnh"
                                                                        className="w-full border rounded px-2 py-1.5 disabled:bg-gray-100"
                                                                    />
                                                                </label>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => saveOverride(person!)}
                                                                    disabled={saving || (draftPct !== '' && !tierOptions.includes(Number(draftPct)))}
                                                                    className="px-4 py-1.5 rounded bg-purple-600 text-white font-medium hover:bg-purple-700 disabled:bg-gray-400"
                                                                >
                                                                    {saving ? <i className="fa-solid fa-spinner fa-spin"></i> : 'Lưu'}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setEditingName(null)}
                                                                    className="px-3 py-1.5 rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-100"
                                                                >
                                                                    Đóng
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                                {expandedUser === item.participant_name && (
                                                    <tr>
                                                        <td colSpan={isSuperAdmin ? 6 : 5} className="px-4 py-4 bg-gray-50 border-b border-gray-200">
                                                            <div className="bg-white rounded border border-gray-200 overflow-hidden">
                                                                {loadingDetails ? (
                                                                    <div className="p-4 text-center text-gray-500 text-sm">
                                                                        <i className="fa-solid fa-spinner fa-spin mr-2"></i> Đang tải chi tiết...
                                                                    </div>
                                                                ) : details.length > 0 ? (
                                                                    <table className="min-w-full divide-y divide-gray-100">
                                                                        <thead className="bg-gray-100">
                                                                            <tr>
                                                                                <th className="px-4 py-2 text-left text-[11px] font-bold text-gray-500 uppercase">Mã Đơn</th>
                                                                                <th className="px-4 py-2 text-left text-[11px] font-bold text-gray-500 uppercase">Công Đoạn</th>
                                                                                <th className="px-4 py-2 text-left text-[11px] font-bold text-gray-500 uppercase">Ngày Làm</th>
                                                                                <th className="px-4 py-2 text-center text-[11px] font-bold text-gray-500 uppercase">Số Lượng</th>
                                                                                <th className="px-4 py-2 text-right text-[11px] font-bold text-gray-500 uppercase">Thưởng CV Chính</th>
                                                                                <th className="px-4 py-2 text-right text-[11px] font-bold text-gray-500 uppercase">Thưởng CV Phụ</th>
                                                                                <th className="px-4 py-2 text-right text-[11px] font-bold text-gray-500 uppercase">Tổng</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody className="divide-y divide-gray-100">
                                                                            {details.filter(d => d.stage !== 'Moi').map((d, i) => (
                                                                                <tr key={i} className="hover:bg-gray-50">
                                                                                    <td className="px-4 py-2 text-xs font-medium text-gray-900">{d.order_code}</td>
                                                                                    <td className="px-4 py-2 text-xs text-gray-600">
                                                                                        <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium 
                                                                                            ${['ThietKe', 'InKhoLon'].includes(d.stage) ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}>
                                                                                            {STAGE_NAMES[d.stage] || d.stage}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="px-4 py-2 text-xs text-gray-500">
                                                                                        {new Date(d.started_at).toLocaleDateString('vi-VN')}
                                                                                    </td>
                                                                                    <td className="px-4 py-2 text-center text-xs text-gray-500">{d.participant_count} người</td>
                                                                                    <td className="px-4 py-2 text-right text-xs text-gray-600">{d.process_comm?.toLocaleString()}</td>
                                                                                    <td className="px-4 py-2 text-right text-xs text-blue-600">{d.stage_comm?.toLocaleString()}</td>
                                                                                    {/* Dùng total_comm từ CSDL, KHÔNG tự cộng process+stage:
                                                                                        phép cộng tay bỏ mất hệ số mốc doanh số nên tháng có
                                                                                        hệ số khác 100% sẽ lệch với dòng tổng ở bảng cha. */}
                                                                                    <td className="px-4 py-2 text-right text-xs font-bold text-purple-700">{(d.total_comm || 0).toLocaleString()}</td>
                                                                                </tr>
                                                                            ))}
                                                                        </tbody>
                                                                    </table>
                                                                ) : (
                                                                    <div className="p-4 text-center text-gray-500 text-xs italic">
                                                                        Không tìm thấy dữ liệu chi tiết.
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </React.Fragment>
                                            );
                                        })
                                    ) : (
                                        <tr>
                                            <td colSpan={isSuperAdmin ? 6 : 5} className="px-6 py-8 text-center text-gray-500">
                                                {loading ? 'Đang tính toán...' : 'Chưa có dữ liệu. Vui lòng chọn thời gian và bấm "Tính toán".'}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                                {results.length > 0 && (
                                    <tfoot className="bg-gray-100 font-bold">
                                        <tr>
                                            <td className="px-6 py-3">Tổng cộng</td>
                                            <td className="px-6 py-3 text-right">{results.reduce((sum, i) => sum + (i.main_task_comm || 0), 0).toLocaleString('vi-VN')} đ</td>
                                            <td className="px-6 py-3 text-right">{results.reduce((sum, i) => sum + (i.sub_task_comm || 0), 0).toLocaleString('vi-VN')} đ</td>
                                            <td className="px-6 py-3"></td>
                                            {isSuperAdmin && (
                                                <td className="px-6 py-3 text-right text-red-600">
                                                    {(() => {
                                                        const t = results.reduce((sum, i) => sum + (i.deduction_amount || 0), 0);
                                                        return t > 0 ? `-${t.toLocaleString('vi-VN')} đ` : '—';
                                                    })()}
                                                </td>
                                            )}
                                            <td className="px-6 py-3 text-right text-purple-700">{results.reduce((sum, i) => sum + (i.total_comm || 0), 0).toLocaleString('vi-VN')} đ</td>
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>

                        <div className="mt-6 border-t border-gray-100 pt-4 text-xs text-gray-500">
                            <h4 className="font-bold text-gray-700 mb-2 uppercase">Ghi chú tính thưởng:</h4>
                            <div className="space-y-1">
                                <p><strong className="text-gray-900">1. Thưởng CV Chính (Quy Trình Sản Xuất: Bình File, In, Thành Phẩm...):</strong></p>
                                <p className="pl-3 font-mono text-gray-600 bg-gray-50 inline-block rounded px-1 py-0.5 mb-1">
                                    (Doanh thu đơn hàng / Số người làm) × Tỉ lệ Commission (từ Cấu hình) × Điểm năng lực
                                </p>
                                <p><strong className="text-gray-900">2. Thưởng CV Phụ (Dịch Vụ & Công Đoạn: Thiết kế, In khổ lớn, Ép kim...):</strong></p>
                                <p className="pl-3 font-mono text-gray-600 bg-gray-50 inline-block rounded px-1 py-0.5">
                                    Phí dịch vụ (hoặc Doanh thu) × Tỉ lệ Commission
                                </p>
                                <p><strong className="text-gray-900">3. Thưởng Hoa Hồng Sản Xuất (Hệ số mốc doanh số):</strong></p>
                                <p className="pl-3 font-mono text-gray-600 bg-gray-50 inline-block rounded px-1 py-0.5 mb-1">
                                    Thưởng thực nhận = (Thưởng CV Chính + Thưởng CV Phụ) × Hệ số mốc doanh số công ty
                                </p>
                                <p className="pl-3 text-gray-600">
                                    Ngoại lệ: <strong>Cố định QLSX</strong> là Quản lý sản xuất, hệ số không thấp hơn mức cố định, công ty đạt mốc cao hơn thì theo mốc.
                                    <strong> Admin chỉnh</strong> là hệ số bằng mốc Admin chọn riêng cho người đó trong tháng.
                                </p>
                                <p className="mt-2 text-[10px] italic">* Tỉ lệ Commission được ưu tiên lấy theo cấu hình Cá Nhân, nếu không có sẽ lấy theo cấu hình Chung.</p>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default StaffCommissionModal;
