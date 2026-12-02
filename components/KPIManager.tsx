
import React, { useState, useEffect } from 'react';
import { supabase } from '../services/supabaseClient';
import { commissionService } from '../services/commissionService';
import { Profile, SalesTarget, CommissionPolicy, ProductionTierSummary } from '../types';
import { COLORS } from '../constants';
import SalesOvertimeConfig from './SalesOvertimeConfig';
import ProductionManagerTierConfig from './ProductionManagerTierConfig';

interface KPIManagerProps {
    isOpen: boolean;
    onClose: () => void;
}

// ... Imports
// (Removed CommissionPolicy interface as we are moving to sales_targets)

const KPIManager: React.FC<KPIManagerProps> = ({ isOpen, onClose }) => {
    const [activeTab, setActiveTab] = useState<'employees' | 'sales' | 'company' | 'production'>('employees');
    const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

    const [employees, setEmployees] = useState<Profile[]>([]);
    // targets now stores { target_amount, commission_rate }
    const [targets, setTargets] = useState<Record<string, { target: number, rate: number }>>({});
    // Per-month commission tiers: { [userId]: tiers[] }
    const [commissionTiers, setCommissionTiers] = useState<Record<string, any[]>>({});
    const [loading, setLoading] = useState(false);

    // Modal State
    const [configuringEmployee, setConfiguringEmployee] = useState<Profile | null>(null);
    const [showConfigModal, setShowConfigModal] = useState(false);

    // Trigger "Lấy từ tháng trước" cho tab Sản xuất (ProductionTierTab tự xử lý)
    const [productionCopyTrigger, setProductionCopyTrigger] = useState(0);

    // Load Data
    useEffect(() => {
        if (isOpen) {
            fetchEmployees();
            fetchTargets();
        }
    }, [isOpen, selectedMonth, selectedYear]);

    const fetchEmployees = async () => {
        // Ẩn người đã nghỉ: không đặt chỉ tiêu cho người không còn làm
        const { data } = await supabase.from('profiles').select('*').is('deleted_at', null).order('full_name', { ascending: true });
        setEmployees(data || []);
    };

    const fetchTargets = async () => {
        setLoading(true);
        const { data, error } = await supabase
            .from('sales_targets')
            .select('*')
            .eq('period_month', selectedMonth)
            .eq('period_year', selectedYear);

        if (error) {
            console.error(error);
        } else if (data) {
            const map: Record<string, { target: number, rate: number }> = {};
            const tiersMap: Record<string, any[]> = {};
            data.forEach((t: any) => {
                const key = t.entity_type === 'user' ? t.entity_id : t.department_name;
                if (key) {
                    map[key] = { target: t.target_amount, rate: t.commission_rate || 0 };
                    // Load per-month commission_tiers if available
                    if (t.entity_type === 'user' && t.commission_tiers) {
                        tiersMap[t.entity_id] = t.commission_tiers;
                    }
                }
            });
            setTargets(map);
            setCommissionTiers(tiersMap);
        }
        setLoading(false);
    };

    const handleTargetChange = (key: string, field: 'target' | 'rate', value: number) => {
        setTargets(prev => ({
            ...prev,
            [key]: {
                ...prev[key] || { target: 0, rate: 0 },
                [field]: value
            }
        }));
    };

    const saveTargets = async () => {
        setLoading(true);
        const upsertData: any[] = []; // Use any for new column

        // 1. Employee Targets
        if (activeTab === 'employees') {
            employees.forEach(emp => {
                const data = targets[emp.id];
                if (data && data.target !== undefined) {
                    const upsertRow: any = {
                        entity_type: 'user',
                        entity_id: emp.id,
                        period_month: selectedMonth,
                        period_year: selectedYear,
                        target_amount: data.target,
                        commission_rate: 0
                    };
                    // Include per-month commission_tiers if set
                    if (commissionTiers[emp.id]) {
                        upsertRow.commission_tiers = commissionTiers[emp.id];
                    }
                    upsertData.push(upsertRow);
                }
            });
        } else if (activeTab === 'sales') {
            // Bảng hoa hồng NVKD: ghi mốc của từng NVKD, giữ nguyên chỉ tiêu cá nhân
            for (const emp of employees.filter(e => e.role === 'NhanVienKinhDoanh')) {
                const tiers = commissionTiers[emp.id];
                if (!tiers) continue;
                const { errors } = validateTiers(tiers);
                if (errors.length) {
                    alert(`${emp.full_name}: ${errors[0]}`);
                    setLoading(false);
                    return;
                }
                upsertData.push({
                    entity_type: 'user',
                    entity_id: emp.id,
                    period_month: selectedMonth,
                    period_year: selectedYear,
                    target_amount: targets[emp.id]?.target || 0,
                    commission_rate: 0,
                    commission_tiers: [...tiers].sort((a, b) => a.min - b.min)
                });
            }
        } else {
            // Company & Dept
            ['Company', 'Sales'].forEach(dept => {
                const data = targets[dept];
                if (data) {
                    upsertData.push({
                        entity_type: dept === 'Company' ? 'company' : 'department',
                        department_name: dept,
                        period_month: selectedMonth,
                        period_year: selectedYear,
                        target_amount: data.target,
                        commission_rate: data.rate // Save the rate!
                    });
                }
            });
        }

        if (upsertData.length > 0) {
            // Delete existing records for this month/year first, then insert
            for (const row of upsertData) {
                let q = supabase.from('sales_targets').delete()
                    .eq('entity_type', row.entity_type)
                    .eq('period_month', row.period_month)
                    .eq('period_year', row.period_year);
                if (row.entity_id) q = q.eq('entity_id', row.entity_id);
                if (row.department_name) q = q.eq('department_name', row.department_name);
                await q;
            }
            const { error } = await supabase.from('sales_targets').insert(upsertData);
            if (error) alert('Lỗi lưu KPI: ' + error.message);
            else alert('Đã lưu KPI & Cấu hình thưởng thành công!');
        }
        setLoading(false);
    };

    const handleCopyFromPreviousMonth = async () => {
        if (!confirm(`Bạn có chắc muốn sao chép cấu hình KPI từ tháng trước (Tháng ${selectedMonth === 1 ? 12 : selectedMonth - 1}/${selectedMonth === 1 ? selectedYear - 1 : selectedYear}) sang tháng hiện tại không? Dữ liệu hiện tại sẽ bị ghi đè.`)) {
            return;
        }

        // Tab Sản xuất: để ProductionTierTab tự nạp mốc tháng trước
        if (activeTab === 'production') {
            setProductionCopyTrigger(prev => prev + 1);
            return;
        }

        setLoading(true);

        const prevMonth = selectedMonth === 1 ? 12 : selectedMonth - 1;
        const prevYear = selectedMonth === 1 ? selectedYear - 1 : selectedYear;

        const { data, error } = await supabase
            .from('sales_targets')
            .select('*')
            .eq('period_month', prevMonth)
            .eq('period_year', prevYear);

        if (error) {
            console.error(error);
            alert('Lỗi sao chép dữ liệu: ' + error.message);
        } else if (data && data.length > 0) {
            const map: Record<string, { target: number, rate: number }> = {};
            const tiersMap: Record<string, any[]> = {};
            data.forEach((t: any) => {
                const key = t.entity_type === 'user' ? t.entity_id : t.department_name;
                if (key) map[key] = { target: t.target_amount, rate: t.commission_rate || 0 };
                // Also copy per-month commission_tiers
                if (t.entity_type === 'user' && t.commission_tiers) {
                    tiersMap[t.entity_id] = t.commission_tiers;
                }
            });
            setTargets(map);
            setCommissionTiers(tiersMap);
            alert(`Đã tải ${data.length} dòng dữ liệu KPI (bao gồm cấu hình hoa hồng) từ tháng ${prevMonth}/${prevYear}. Vui lòng kiểm tra và nhấn "Lưu Cấu Hình" để áp dụng.`);
        } else {
            alert(`Không tìm thấy dữ liệu KPI của tháng ${prevMonth}/${prevYear}.`);
        }
        setLoading(false);
    };

    const handleSaveCommissionConfig = async (updatedEmp: Profile) => {
        const tiers = updatedEmp.commission_tiers || [];

        // Save to sales_targets per month (not profiles)
        // Delete then insert to avoid conflict issues
        await supabase.from('sales_targets').delete()
            .eq('entity_type', 'user')
            .eq('entity_id', updatedEmp.id)
            .eq('period_month', selectedMonth)
            .eq('period_year', selectedYear);
        const { error } = await supabase.from('sales_targets').insert({
            entity_type: 'user',
            entity_id: updatedEmp.id,
            period_month: selectedMonth,
            period_year: selectedYear,
            target_amount: targets[updatedEmp.id]?.target || 0,
            commission_rate: 0,
            commission_tiers: tiers
        });

        if (error) {
            alert("Lỗi lưu cấu hình hoa hồng: " + error.message);
        } else {
            // Update local state
            setCommissionTiers(prev => ({ ...prev, [updatedEmp.id]: tiers }));
            setShowConfigModal(false);
            setConfiguringEmployee(null);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
            <div className="bg-white rounded-lg w-full max-w-5xl h-[85vh] flex flex-col shadow-2xl animate-fade-in-up">
                {/* Header */}
                <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center bg-blue-600 text-white rounded-t-lg">
                    <div>
                        <h2 className="text-xl font-bold">Thiết lập KPI & Hoa hồng</h2>
                        <p className="text-sm text-blue-100">Cấu hình chỉ tiêu và tỷ lệ thưởng nhóm (Tính theo Doanh thu CHƯA VAT)</p>
                    </div>
                    <button onClick={onClose} className="text-blue-100 hover:text-white">
                        <i className="fa-solid fa-xmark text-2xl"></i>
                    </button>
                </div>

                {/* Toolbar */}
                <div className="px-6 py-4 bg-gray-50 border-b flex justify-between items-center">
                    <div className="flex items-center gap-4">
                        <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded border">
                            <span className="text-gray-500 text-sm">Tháng:</span>
                            <select
                                value={selectedMonth}
                                onChange={e => setSelectedMonth(parseInt(e.target.value))}
                                className="font-bold text-gray-700 outline-none"
                            >
                                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                    <option key={m} value={m}>Tháng {m}</option>
                                ))}
                            </select>
                        </div>
                        <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded border">
                            <span className="text-gray-500 text-sm">Năm:</span>
                            <select
                                value={selectedYear}
                                onChange={e => setSelectedYear(parseInt(e.target.value))}
                                className="font-bold text-gray-700 outline-none"
                            >
                                {[2024, 2025, 2026, 2027, 2028, 2029, 2030].map(y => (
                                    <option key={y} value={y}>{y}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="flex bg-gray-200 rounded p-1">
                        <button
                            onClick={() => setActiveTab('employees')}
                            className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${activeTab === 'employees' ? 'bg-white shadow text-blue-600' : 'text-gray-600 hover:text-gray-800'}`}
                        >
                            Nhân viên
                        </button>
                        <button
                            onClick={() => setActiveTab('sales')}
                            className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${activeTab === 'sales' ? 'bg-white shadow text-blue-600' : 'text-gray-600 hover:text-gray-800'}`}
                        >
                            Kinh doanh
                        </button>
                        <button
                            onClick={() => setActiveTab('company')}
                            className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${activeTab === 'company' ? 'bg-white shadow text-blue-600' : 'text-gray-600 hover:text-gray-800'}`}
                        >
                            Công ty & Phòng ban
                        </button>
                        <button
                            onClick={() => setActiveTab('production')}
                            className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${activeTab === 'production' ? 'bg-white shadow text-orange-600' : 'text-gray-600 hover:text-gray-800'}`}
                        >
                            Sản xuất
                        </button>
                    </div>

                    <button
                        onClick={handleCopyFromPreviousMonth}
                        disabled={loading}
                        className="ml-4 px-3 py-1.5 bg-orange-100 text-orange-700 rounded hover:bg-orange-200 text-sm font-medium flex items-center gap-2 border border-orange-200"
                        title="Sao chép từ tháng trước"
                    >
                        <i className="fa-solid fa-copy"></i>
                        Lấy từ tháng trước
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-auto p-6">
                    {activeTab === 'production' ? (
                        <>
                            <ProductionTierTab month={selectedMonth} year={selectedYear} copyTrigger={productionCopyTrigger} />
                            <ProductionManagerTierConfig />
                        </>
                    ) : activeTab === 'sales' ? (
                        <>
                            <SalesTierTable employees={employees} commissionTiers={commissionTiers} setCommissionTiers={setCommissionTiers} />
                            <SalesOvertimeConfig />
                        </>
                    ) : activeTab === 'employees' ? (
                        <table className="w-full text-sm">
                            <thead className="bg-gray-100 text-gray-600 border-b">
                                <tr>
                                    <th className="px-4 py-3 text-left w-1/4">Nhân viên</th>
                                    <th className="px-4 py-3 text-left w-1/4">Chức vụ</th>
                                    <th className="px-4 py-3 text-right w-1/4">Chỉ tiêu (Chưa VAT)</th>
                                    <th className="px-4 py-3 text-center w-1/4">Cấu hình Hoa hồng</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y text-gray-700">
                                {employees.map(emp => (
                                    <tr key={emp.id} className="hover:bg-blue-50">
                                        <td className="px-4 py-3 font-medium text-gray-800">{emp.full_name}</td>
                                        <td className="px-4 py-3 text-gray-500">{emp.position || emp.role}</td>
                                        <td className="px-4 py-3 text-right">
                                            <input
                                                type="number"
                                                className="w-32 px-2 py-1 border rounded text-right font-medium focus:ring-2 focus:ring-blue-500 outline-none"
                                                placeholder="0"
                                                value={targets[emp.id]?.target || ''}
                                                onChange={e => handleTargetChange(emp.id, 'target', parseFloat(e.target.value))}
                                            />
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            {/* Show Config for Sales OR Manager Production */}
                                            {(emp.role === 'NhanVienKinhDoanh' || emp.role === 'QuanLySanXuat' || emp.role === 'Admin') && (
                                                <button
                                                    onClick={() => {
                                                        // Use per-month tiers if available, fallback to profile tiers
                                                        const monthTiers = commissionTiers[emp.id];
                                                        const empWithTiers = monthTiers
                                                            ? { ...emp, commission_tiers: monthTiers }
                                                            : emp;
                                                        setConfiguringEmployee(empWithTiers);
                                                        setShowConfigModal(true);
                                                    }}
                                                    className="text-xs px-3 py-1.5 bg-indigo-50 text-indigo-600 rounded-full hover:bg-indigo-100 font-medium flex items-center justify-center gap-1 mx-auto transition-colors"
                                                    title={emp.role === 'QuanLySanXuat' ? 'Tính trên Tổng Doanh Thu' : 'Tính trên Doanh Số Cá Nhân'}
                                                >
                                                    <i className="fa-solid fa-gear"></i>
                                                    {(commissionTiers[emp.id] || emp.commission_tiers)?.length ? `${(commissionTiers[emp.id] || emp.commission_tiers).length} mốc` : 'Cấu hình'}
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <table className="w-full text-sm">
                            <thead className="bg-gray-100 text-gray-600 border-b">
                                <tr>
                                    <th className="px-4 py-3 text-left w-1/3">Đơn vị</th>
                                    <th className="px-4 py-3 text-right w-1/3">Chỉ tiêu (Chưa VAT)</th>
                                    <th className="px-4 py-3 text-right w-1/3">% Thưởng (Nếu đạt)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y relative">
                                <tr className="hover:bg-blue-50">
                                    <td className="px-4 py-4 font-bold text-gray-800 text-base">Toàn Công Ty</td>
                                    <td className="px-4 py-4 text-right">
                                        <input
                                            type="number"
                                            className="w-48 px-3 py-2 border rounded text-right font-bold text-lg focus:ring-2 focus:ring-blue-500 outline-none text-blue-600"
                                            placeholder="0"
                                            value={targets['Company']?.target || ''}
                                            onChange={e => handleTargetChange('Company', 'target', parseFloat(e.target.value))}
                                        />
                                    </td>
                                    <td className="px-4 py-4 text-right">
                                        {/* Company Global Bonus Rate - Usually unused but available */}
                                        <input
                                            type="number" step="0.1"
                                            className="w-24 px-3 py-2 border rounded text-right font-bold text-lg focus:ring-2 focus:ring-blue-500 outline-none text-orange-500"
                                            placeholder="%"
                                            value={targets['Company']?.rate || ''}
                                            onChange={e => handleTargetChange('Company', 'rate', parseFloat(e.target.value))}
                                        />
                                    </td>
                                </tr>
                                <tr className="hover:bg-blue-50">
                                    <td className="px-4 py-4 font-bold text-gray-800 text-base">Phòng Kinh Doanh</td>
                                    <td className="px-4 py-4 text-right">
                                        <input
                                            type="number"
                                            className="w-48 px-3 py-2 border rounded text-right font-bold text-lg focus:ring-2 focus:ring-blue-500 outline-none text-green-600"
                                            placeholder="0"
                                            value={targets['Sales']?.target || ''}
                                            onChange={e => handleTargetChange('Sales', 'target', parseFloat(e.target.value))}
                                        />
                                    </td>
                                    <td className="px-4 py-4 text-right">
                                        <div className="flex items-center justify-end gap-2">
                                            <input
                                                type="number" step="0.1"
                                                className="w-24 px-3 py-2 border rounded text-right font-bold text-lg focus:ring-2 focus:ring-blue-500 outline-none text-red-600"
                                                placeholder="%"
                                                value={targets['Sales']?.rate || ''}
                                                onChange={e => handleTargetChange('Sales', 'rate', parseFloat(e.target.value))}
                                            />
                                            <span className="font-bold text-gray-500">%</span>
                                        </div>
                                        <div className="text-xs text-gray-400 mt-1">Thưởng khi đạt chỉ tiêu nhóm</div>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 border-t bg-gray-50 flex justify-end gap-3">
                    <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-200 rounded font-medium">Đóng</button>
                    <button
                        onClick={saveTargets}
                        disabled={loading}
                        className="px-6 py-2 bg-blue-600 text-white rounded font-bold hover:bg-blue-700 shadow-sm disabled:bg-gray-400 flex items-center gap-2"
                    >
                        {loading && <i className="fa-solid fa-spinner fa-spin"></i>}
                        Lưu Cấu Hình
                    </button>
                </div>
            </div>

            {/* COMMISSION CONFIG MODAL */}
            {showConfigModal && configuringEmployee && (
                <CommissionConfigModal
                    employee={configuringEmployee}
                    onClose={() => setShowConfigModal(false)}
                    onSave={handleSaveCommissionConfig}
                    initialMonth={selectedMonth}
                    initialYear={selectedYear}
                />
            )}
        </div>
    );
};

// Production Tier Configuration Tab
const ProductionTierTab: React.FC<{ month: number; year: number; copyTrigger?: number }> = ({ month, year, copyTrigger }) => {
    const [tiers, setTiers] = useState<CommissionPolicy[]>([]);
    const [summary, setSummary] = useState<ProductionTierSummary | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    // threshold_min / rate để null được: ô đang gõ dở có thể trống.
    // Ép về 0 ngay lúc gõ sẽ khiến xoá trắng ô là số 0 nhảy vào, gõ không nổi.
    // Chỉ quy null -> 0 lúc lưu.
    const [editTiers, setEditTiers] = useState<{ id: string | null; threshold_min: number | null; threshold_max: number | null; rate: number | null }[]>([]);
    // Tháng này đang lấy mốc riêng hay mượn mốc chung
    const [tierSource, setTierSource] = useState<'month' | 'global' | 'none'>('month');
    const [savingGlobal, setSavingGlobal] = useState(false);

    useEffect(() => {
        loadData();
    }, [month, year]);

    // "Lấy từ tháng trước" cho tab Sản xuất: nạp mốc tháng trước vào editor (chưa lưu)
    useEffect(() => {
        if (!copyTrigger) return;
        copyFromPreviousMonth();
    }, [copyTrigger]);

    const copyFromPreviousMonth = async () => {
        const prevMonth = month === 1 ? 12 : month - 1;
        const prevYear = month === 1 ? year - 1 : year;
        setLoading(true);
        try {
            const prevTiers = await commissionService.getProductionTiers(prevMonth, prevYear);
            if (prevTiers.length > 0) {
                setEditTiers(prevTiers.map(t => ({
                    id: null,
                    threshold_min: t.threshold_min || 0,
                    threshold_max: t.threshold_max || null,
                    rate: t.rate
                })));
                alert(`Đã nạp ${prevTiers.length} mốc từ tháng ${prevMonth}/${prevYear}. Vui lòng kiểm tra và nhấn "Lưu Mốc Thưởng Sản Xuất" để áp dụng cho tháng ${month}/${year}.`);
            } else {
                alert(`Không tìm thấy mốc thưởng sản xuất của tháng ${prevMonth}/${prevYear}.`);
            }
        } catch (err: any) {
            console.error('Copy production tiers error:', err);
            alert('Lỗi sao chép: ' + err.message);
        }
        setLoading(false);
    };

    const loadData = async () => {
        setLoading(true);
        try {
            const [tiersData, summaryData, sourceData] = await Promise.all([
                commissionService.getProductionTiers(month, year),
                commissionService.getProductionCommissionSummary(month, year),
                commissionService.getProductionTierSource(month, year)
            ]);
            setTierSource(sourceData);
            setTiers(tiersData);
            setEditTiers(tiersData.map(t => ({
                id: t.id,
                threshold_min: t.threshold_min || 0,
                threshold_max: t.threshold_max || null,
                rate: t.rate
            })));
            setSummary(summaryData);
        } catch (err) {
            console.error('Load production tiers error:', err);
        }
        setLoading(false);
    };

    const formatMoney = (amount: number) => {
        if (amount >= 1000000) return `${(amount / 1000000).toFixed(0)} triệu`;
        return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
    };

    const addTier = () => {
        setEditTiers(prev => [...prev, { id: null, threshold_min: 0, threshold_max: null, rate: 0 }]);
    };

    const removeTier = (index: number) => {
        setEditTiers(prev => prev.filter((_, i) => i !== index));
    };

    const updateTier = (index: number, field: string, value: number | null) => {
        setEditTiers(prev => prev.map((t, i) => i === index ? { ...t, [field]: value } : t));
    };

    /**
     * "Đến" ĐÚNG RA của một mốc = "Từ" của mốc thấp nhất nằm cao hơn nó
     * (mốc cao nhất = null, tức vô cực).
     * Dùng cho nút "Tự điền cột Đến" và để phát hiện khoảng lệch.
     */
    const getTierMax = (min: number): number | null => {
        const higher = editTiers
            .map(t => t.threshold_min || 0)
            .filter(v => v > min);
        return higher.length > 0 ? Math.min(...higher) : null;
    };

    /** Điền cả cột "Đến" cho liền mạch, khỏi phải gõ tay từng ô. */
    const autoFillTierMax = () => {
        setEditTiers(prev => prev.map(t => ({
            ...t,
            threshold_max: getTierMax(t.threshold_min || 0)
        })));
    };

    /**
     * Các mốc có "Đến" lệch khỏi "Từ" của mốc kế tiếp.
     * Sau fix_production_tier_gap.sql thì lệch KHÔNG làm mất thưởng nữa
     * (hàm tính bỏ hẳn chặn trên), nhưng bảng sẽ hiển thị sai mức thực áp
     * -> cảnh báo chứ không chặn Lưu.
     */
    const mismatchedTiers = editTiers.filter(t => {
        const expected = getTierMax(t.threshold_min || 0);
        return (t.threshold_max ?? null) !== expected;
    });

    /**
     * Hỏi rồi gửi thông báo doanh số + mốc mới cho nhân viên sản xuất.
     * Hỏi trước vì Admin có thể sửa nháp nhiều lần.
     * Lỗi gửi KHÔNG được làm hỏng luồng lưu cấu hình -> nuốt lỗi, chỉ báo nhẹ.
     */
    const offerNotify = async (headline: string) => {
        if (!window.confirm(
            `Gửi thông báo mốc thưởng mới cho nhân viên sản xuất?\n\n` +
            `Họ sẽ thấy doanh số tháng ${month}/${year} và bảng mốc mới ở chuông thông báo.`
        )) return;

        try {
            const sent = await commissionService.notifyProductionRevenue(month, year, headline);
            if (sent > 0) {
                alert(`Đã gửi thông báo cho ${sent} nhân viên.`);
            } else {
                alert('Nội dung thông báo không đổi so với lần gửi gần đây, đã bỏ qua để tránh trùng.');
            }
        } catch (err: any) {
            console.error('Notify production revenue error:', err);
            alert('Đã lưu cấu hình, nhưng gửi thông báo lỗi: ' + err.message);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            await commissionService.saveProductionTiers(
                [...editTiers]
                    .sort((a, b) => (a.threshold_min || 0) - (b.threshold_min || 0))
                    .map(t => ({
                        threshold_min: t.threshold_min || 0,   // ô trống -> 0 ở bước lưu
                        threshold_max: t.threshold_max ?? null, // trống = vô cực
                        rate: t.rate || 0
                    })),
                month,
                year
            );
            alert('Đã lưu cấu hình mốc thưởng sản xuất!');
            await loadData();
            await offerNotify('Ban quản lý vừa cập nhật mốc thưởng hoa hồng sản xuất.');
        } catch (err: any) {
            console.error('Save production tiers error:', err);
            alert('Lỗi lưu: ' + err.message);
        }
        setSaving(false);
    };

    // Đặt bộ mốc đang có trên form làm MỐC CHUNG — lưới an toàn cho mọi tháng
    // chưa cấu hình riêng.
    const handleSaveGlobal = async () => {
        if (!window.confirm(
            `Đặt ${editTiers.length} mốc đang hiển thị làm MỐC CHUNG?\n\n` +
            `Mốc chung được dùng cho MỌI tháng chưa cấu hình riêng.\n` +
            `Bộ mốc chung cũ sẽ bị ghi đè.\n\n` +
            `Mốc riêng của các tháng đã cấu hình KHÔNG bị ảnh hưởng.`
        )) return;

        setSavingGlobal(true);
        try {
            await commissionService.saveGlobalProductionTiers(
                [...editTiers]
                    .sort((a, b) => (a.threshold_min || 0) - (b.threshold_min || 0))
                    .map(t => ({
                        threshold_min: t.threshold_min || 0,   // ô trống -> 0 ở bước lưu
                        threshold_max: t.threshold_max ?? null, // trống = vô cực
                        rate: t.rate || 0
                    }))
            );
            alert('Đã đặt làm mốc chung!');
            await loadData();
            await offerNotify('Ban quản lý vừa cập nhật mốc thưởng hoa hồng sản xuất.');
        } catch (err: any) {
            console.error('Save global production tiers error:', err);
            alert('Lỗi lưu mốc chung: ' + err.message);
        }
        setSavingGlobal(false);
    };

    const getTierColor = (pct: number) => {
        if (pct >= 150) return 'text-green-600 bg-green-50 border-green-200';
        if (pct >= 100) return 'text-blue-600 bg-blue-50 border-blue-200';
        if (pct >= 70) return 'text-orange-600 bg-orange-50 border-orange-200';
        return 'text-red-600 bg-red-50 border-red-200';
    };

    if (loading) return <div className="flex justify-center py-12"><i className="fa-solid fa-spinner fa-spin text-2xl text-gray-400"></i></div>;

    return (
        <div className="space-y-6">
            {/* Current Status Banner */}
            {summary && (
                <div className={`rounded-lg border-2 p-4 ${getTierColor(summary.current_tier_pct)}`}>
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className="font-bold text-lg">Doanh số tháng {month}/{year}</h3>
                            <p className="text-2xl font-bold mt-1">{formatMoney(summary.total_revenue)}</p>
                        </div>
                        <div className="text-right">
                            <p className="text-sm font-medium opacity-75">Mốc thưởng hiện tại</p>
                            <p className="text-3xl font-bold">{summary.current_tier_pct}%</p>
                            {summary.current_tier_pct === 0 && (
                                <p className="text-xs mt-1 font-medium">Chưa đạt mốc thưởng</p>
                            )}
                        </div>
                    </div>
                    {summary.next_tier_threshold && (
                        <div className="mt-3 pt-3 border-t border-current opacity-60">
                            <p className="text-sm">
                                Mốc tiếp theo: <strong>{formatMoney(summary.next_tier_threshold)}</strong> → <strong>{summary.next_tier_pct}%</strong>
                                {' '}(còn thiếu <strong>{formatMoney(summary.next_tier_threshold - summary.total_revenue)}</strong>)
                            </p>
                        </div>
                    )}
                </div>
            )}

            {/* Info */}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
                <i className="fa-solid fa-circle-info mr-2"></i>
                <strong>Thưởng Hoa Hồng Sản Xuất:</strong> Hệ số này nhân với tổng thưởng (CV chính + CV phụ) của nhân viên sản xuất.
                Doanh số tính theo tổng đơn hoàn thành toàn công ty (chưa VAT).
            </div>

            {/* Nguồn mốc: riêng của tháng hay mượn mốc chung */}
            {tierSource === 'month' && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800">
                    <i className="fa-solid fa-circle-check mr-2"></i>
                    Tháng {month}/{year} <strong>đang dùng mốc riêng</strong> của tháng này.
                </div>
            )}
            {tierSource === 'global' && (
                <div className="bg-yellow-50 border border-yellow-300 rounded-lg p-3 text-sm text-yellow-800">
                    <i className="fa-solid fa-triangle-exclamation mr-2"></i>
                    Tháng {month}/{year} <strong>chưa cấu hình riêng — đang mượn mốc chung</strong>.
                    Bấm <strong>Lưu Cấu Hình</strong> để chốt bộ mốc này thành mốc riêng của tháng.
                </div>
            )}
            {tierSource === 'none' && (
                <div className="bg-red-50 border border-red-300 rounded-lg p-3 text-sm text-red-800">
                    <i className="fa-solid fa-circle-exclamation mr-2"></i>
                    <strong>Chưa có mốc nào, kể cả mốc chung.</strong> Mọi nhân viên sản xuất sẽ nhận
                    0% thưởng tháng {month}/{year}. Hãy nhập mốc rồi bấm <strong>Lưu Cấu Hình</strong>.
                </div>
            )}

            {/* Tier Configuration Table */}
            <div className="flex justify-between items-center">
                <h3 className="font-bold text-gray-700">Cấu hình mốc thưởng</h3>
                <div className="flex gap-2">
                    <button
                        onClick={autoFillTierMax}
                        disabled={editTiers.length === 0}
                        title="Điền cột Đến = Từ của mốc kế tiếp, cho bảng liền mạch"
                        className="px-3 py-1.5 border border-gray-300 text-gray-700 rounded hover:bg-gray-100 text-sm font-medium disabled:opacity-40"
                    >
                        <i className="fa-solid fa-wand-magic-sparkles mr-1"></i> Tự điền cột Đến
                    </button>
                    <button onClick={addTier} className="px-3 py-1.5 bg-green-600 text-white rounded hover:bg-green-700 text-sm font-medium">
                        <i className="fa-solid fa-plus mr-1"></i> Thêm mốc
                    </button>
                </div>
            </div>

            <div className="border rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                    <thead className="bg-gray-100 border-b">
                        <tr>
                            <th className="px-4 py-3 text-right">Từ (Chưa VAT)</th>
                            <th className="px-2 py-3 text-center">→</th>
                            <th className="px-4 py-3 text-right">Đến (Chưa VAT)</th>
                            <th className="px-4 py-3 text-center">% Hoa hồng SX</th>
                            <th className="px-4 py-3 text-center w-16">Xóa</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {editTiers.map((tier, index) => (
                            <tr key={index} className="hover:bg-gray-50">
                                {/* Cả 3 ô: value dùng `?? ''` để xoá trắng được khi đang gõ
                                    (ép về 0 ngay lúc gõ sẽ chèn số 0 vào, gõ không nổi).
                                    onWheel blur: input number bị đổi giá trị khi lăn chuột,
                                    mà bảng này nằm trong modal có thanh cuộn -> cuộn trang
                                    có thể âm thầm đổi mốc doanh số. */}
                                <td className="px-4 py-2">
                                    <input
                                        type="number"
                                        className="w-full border rounded px-2 py-1.5 text-right focus:ring-2 focus:ring-orange-500 outline-none"
                                        value={tier.threshold_min ?? ''}
                                        onWheel={e => e.currentTarget.blur()}
                                        onChange={e => updateTier(index, 'threshold_min',
                                            e.target.value === '' ? null : Number(e.target.value))}
                                    />
                                </td>
                                <td className="px-2 py-2 text-center text-gray-400"><i className="fa-solid fa-arrow-right"></i></td>
                                <td className="px-4 py-2">
                                    <input
                                        type="number"
                                        className="w-full border rounded px-2 py-1.5 text-right focus:ring-2 focus:ring-orange-500 outline-none"
                                        placeholder="∞ (không giới hạn)"
                                        value={tier.threshold_max ?? ''}
                                        onWheel={e => e.currentTarget.blur()}
                                        onChange={e => updateTier(index, 'threshold_max',
                                            e.target.value === '' ? null : Number(e.target.value))}
                                    />
                                </td>
                                <td className="px-4 py-2">
                                    <div className="flex items-center justify-center gap-1">
                                        <input
                                            type="number" step="1"
                                            className="w-20 border rounded px-2 py-1.5 text-center font-bold text-orange-600 focus:ring-2 focus:ring-orange-500 outline-none"
                                            value={tier.rate ?? ''}
                                            onWheel={e => e.currentTarget.blur()}
                                            onChange={e => updateTier(index, 'rate',
                                                e.target.value === '' ? null : Number(e.target.value))}
                                        />
                                        <span className="text-gray-500 font-bold">%</span>
                                    </div>
                                </td>
                                <td className="px-4 py-2 text-center">
                                    <button onClick={() => removeTier(index)} className="text-red-400 hover:text-red-600">
                                        <i className="fa-solid fa-trash"></i>
                                    </button>
                                </td>
                            </tr>
                        ))}
                        {editTiers.length === 0 && (
                            <tr>
                                <td colSpan={5} className="py-8 text-center text-gray-400 italic">Chưa có mốc thưởng nào. Nhấn "Thêm mốc" để bắt đầu.</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {/* Cảnh báo cột "Đến" lệch — KHÔNG chặn Lưu */}
            {mismatchedTiers.length > 0 && (
                <div className="bg-yellow-50 border border-yellow-300 rounded-lg p-3 text-sm text-yellow-800">
                    <div className="font-bold mb-1">
                        <i className="fa-solid fa-triangle-exclamation mr-2"></i>
                        Cột "Đến" đang lệch ở {mismatchedTiers.length} mốc
                    </div>
                    <ul className="list-disc list-inside mb-1">
                        {mismatchedTiers.map((t, i) => (
                            <li key={i}>
                                Mốc từ <strong>{(t.threshold_min || 0).toLocaleString('vi-VN')}</strong> ghi đến{' '}
                                <strong>{t.threshold_max?.toLocaleString('vi-VN') ?? '∞'}</strong>, nhưng thực tế áp tới{' '}
                                <strong>{getTierMax(t.threshold_min || 0)?.toLocaleString('vi-VN') ?? '∞'}</strong>
                            </li>
                        ))}
                    </ul>
                    Cột "Đến" chỉ để hiển thị. Mức thực tế được áp là <strong>mốc cao nhất đã vượt qua</strong>.
                    Bấm <strong>Tự điền cột Đến</strong> để cho khớp.
                </div>
            )}

            {/* Note about below min threshold */}
            <p className="text-xs text-gray-500 italic">
                * Doanh số dưới mốc thấp nhất ({editTiers.length > 0 ? formatMoney(Math.min(...editTiers.map(t => t.threshold_min || 0))) : '—'}) sẽ nhận 0% thưởng hoa hồng sản xuất.
            </p>

            {/* Save Button */}
            <div className="flex justify-end gap-3">
                <button
                    onClick={handleSaveGlobal}
                    disabled={savingGlobal || saving || editTiers.length === 0}
                    title="Dùng bộ mốc này cho mọi tháng chưa cấu hình riêng"
                    className="px-4 py-2 border border-gray-300 text-gray-700 rounded font-medium hover:bg-gray-100 disabled:opacity-40 flex items-center gap-2"
                >
                    {savingGlobal && <i className="fa-solid fa-spinner fa-spin"></i>}
                    <i className="fa-solid fa-globe"></i>
                    Đặt làm mốc chung
                </button>
                <button
                    onClick={handleSave}
                    disabled={saving || savingGlobal}
                    className="px-6 py-2 bg-orange-600 text-white rounded font-bold hover:bg-orange-700 shadow-sm disabled:bg-gray-400 flex items-center gap-2"
                >
                    {saving && <i className="fa-solid fa-spinner fa-spin"></i>}
                    Lưu Mốc Thưởng Sản Xuất
                </button>
            </div>
            <p className="text-xs text-gray-500 italic text-right">
                <strong>Mốc chung</strong> là lưới an toàn: tháng nào chưa cấu hình riêng sẽ tự dùng bộ mốc chung này.
            </p>
        </div>
    );
};

// Bảng cấu hình hoa hồng NVKD: mỗi NVKD một dòng, sửa mốc trực tiếp (tab "Kinh doanh")
type SalesTier = { min: number; max: number; rate: number; note?: string };

// Mốc sai (errors) chặn lưu; mốc lệch (warnings) chỉ cảnh báo.
// max = 0 nghĩa là không giới hạn, chỉ hợp lệ ở mốc cuối.
const validateTiers = (tiers: SalesTier[]): { errors: string[]; warnings: string[] } => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const sorted = [...tiers].sort((a, b) => a.min - b.min);
    sorted.forEach((t, i) => {
        const isLast = i === sorted.length - 1;
        if (t.rate < 0) errors.push(`Mốc ${i + 1}: % hoa hồng không được âm`);
        if (t.max > 0 && t.min >= t.max) errors.push(`Mốc ${i + 1}: "Từ" phải nhỏ hơn "Đến"`);
        if (!isLast && !(t.max > 0)) errors.push(`Mốc ${i + 1}: mốc không giới hạn (∞) chỉ được đặt ở mốc cuối`);
        if (!isLast && t.max > 0) {
            const next = sorted[i + 1];
            if (next.min < t.max) warnings.push(`Mốc ${i + 1} và ${i + 2} chồng nhau`);
            else if (next.min > t.max) warnings.push(`Có khoảng hở giữa mốc ${i + 1} và ${i + 2}`);
        }
    });
    return { errors, warnings };
};

const SalesTierTable: React.FC<{
    employees: Profile[];
    commissionTiers: Record<string, any[]>;
    setCommissionTiers: React.Dispatch<React.SetStateAction<Record<string, any[]>>>;
}> = ({ employees, commissionTiers, setCommissionTiers }) => {
    const reps = employees.filter(e => e.role === 'NhanVienKinhDoanh');
    const hasOwn = (emp: Profile) => commissionTiers[emp.id] !== undefined;
    const tiersOf = (emp: Profile): SalesTier[] => (commissionTiers[emp.id] ?? emp.commission_tiers ?? []) as SalesTier[];
    const setTiers = (emp: Profile, next: SalesTier[]) => setCommissionTiers(prev => ({ ...prev, [emp.id]: next }));
    const updateTier = (emp: Profile, index: number, field: keyof SalesTier, value: number) =>
        setTiers(emp, tiersOf(emp).map((t, i) => (i === index ? { ...t, [field]: value } : t)));
    const addTier = (emp: Profile) => {
        const cur = tiersOf(emp);
        const lastMax = cur.length ? Math.max(...cur.map(t => t.max || 0)) : 0;
        setTiers(emp, [...cur, { min: lastMax, max: 0, rate: 0, note: '' }]);
    };
    const removeTier = (emp: Profile, index: number) => setTiers(emp, tiersOf(emp).filter((_, i) => i !== index));

    if (reps.length === 0) {
        return <p className="text-sm text-gray-500 italic">Chưa có nhân viên kinh doanh nào.</p>;
    }

    return (
        <div>
            <p className="text-sm text-gray-500 italic mb-3">
                Mỗi nhân viên kinh doanh một dòng. Nhập các mốc Doanh số (Chưa VAT) và % hoa hồng, để trống ô "Đến" ở mốc cuối nghĩa là không giới hạn. Bấm "Lưu Cấu Hình" để áp dụng cho tháng đang chọn.
            </p>
            <table className="w-full text-sm">
                <thead className="bg-gray-100 text-gray-600 border-b">
                    <tr>
                        <th className="px-4 py-3 text-left w-48">Nhân viên</th>
                        <th className="px-4 py-3 text-left">Mốc hoa hồng (Từ → Đến, %)</th>
                        <th className="px-4 py-3 text-center w-20">Số mốc</th>
                    </tr>
                </thead>
                <tbody className="divide-y text-gray-700">
                    {reps.map(emp => {
                        const tiers = tiersOf(emp);
                        const { errors, warnings } = validateTiers(tiers);
                        return (
                            <tr key={emp.id} className="align-top hover:bg-blue-50">
                                <td className="px-4 py-3">
                                    <div className="font-medium text-gray-800">{emp.full_name}</div>
                                    {!hasOwn(emp) && (
                                        <div className="text-xs text-gray-400 mt-1">Đang dùng mặc định từ hồ sơ</div>
                                    )}
                                </td>
                                <td className="px-4 py-3">
                                    <div className="space-y-2">
                                        {tiers.map((tier, index) => (
                                            <div key={index} className="flex items-center gap-2">
                                                <input
                                                    type="number"
                                                    className="w-36 border rounded px-2 py-1 text-right focus:ring-2 focus:ring-indigo-500 outline-none"
                                                    value={tier.min}
                                                    onChange={e => updateTier(emp, index, 'min', Number(e.target.value) || 0)}
                                                />
                                                <i className="fa-solid fa-arrow-right text-gray-400"></i>
                                                <input
                                                    type="number"
                                                    className="w-36 border rounded px-2 py-1 text-right focus:ring-2 focus:ring-indigo-500 outline-none"
                                                    placeholder="∞"
                                                    value={tier.max || ''}
                                                    onChange={e => updateTier(emp, index, 'max', Number(e.target.value) || 0)}
                                                />
                                                <input
                                                    type="number" step="0.1"
                                                    className="w-20 border rounded px-2 py-1 text-center font-bold text-indigo-600 focus:ring-2 focus:ring-indigo-500 outline-none"
                                                    value={tier.rate}
                                                    onChange={e => updateTier(emp, index, 'rate', Number(e.target.value) || 0)}
                                                />
                                                <span className="text-gray-500 font-bold">%</span>
                                                <button onClick={() => removeTier(emp, index)} className="text-red-400 hover:text-red-600 px-1" title="Xóa mốc">
                                                    <i className="fa-solid fa-trash"></i>
                                                </button>
                                            </div>
                                        ))}
                                        {tiers.length === 0 && (
                                            <div className="text-xs text-gray-400">Chưa có mốc nào: hoa hồng cá nhân sẽ bằng 0.</div>
                                        )}
                                        <button onClick={() => addTier(emp)} className="text-xs px-2.5 py-1 bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                                            <i className="fa-solid fa-plus"></i> Thêm mốc
                                        </button>
                                        {errors.map((m, i) => <div key={'e' + i} className="text-xs text-red-600">{m}</div>)}
                                        {warnings.map((m, i) => <div key={'w' + i} className="text-xs text-amber-600">{m}</div>)}
                                    </div>
                                </td>
                                <td className="px-4 py-3 text-center text-gray-500">{tiers.length}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};

// Internal Component for Commission Config
const CommissionConfigModal: React.FC<{
    employee: Profile,
    onClose: () => void,
    onSave: (updatedEmp: Profile) => void,
    initialMonth?: number,
    initialYear?: number
}> = ({ employee, onClose, onSave, initialMonth, initialYear }) => {
    const [tiers, setTiers] = useState<{ min: number; max: number; rate: number; note?: string }[]>(
        employee.commission_tiers || []
    );
    const [viewMonth, setViewMonth] = useState(initialMonth || new Date().getMonth() + 1);
    const [viewYear, setViewYear] = useState(initialYear || new Date().getFullYear());
    const [loadingMonth, setLoadingMonth] = useState(false);

    const isProductionManager = employee.role === 'QuanLySanXuat';

    // Load tiers cho tháng được chọn
    const loadMonthTiers = async (month: number, year: number) => {
        setLoadingMonth(true);
        try {
            const { data } = await supabase
                .from('sales_targets')
                .select('commission_tiers')
                .eq('entity_type', 'user')
                .eq('entity_id', employee.id)
                .eq('period_month', month)
                .eq('period_year', year)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (data?.commission_tiers) {
                setTiers(data.commission_tiers);
            } else {
                // Fallback: dùng tiers từ profiles
                setTiers(employee.commission_tiers || []);
            }
        } catch {
            setTiers(employee.commission_tiers || []);
        }
        setLoadingMonth(false);
    };

    const handleMonthChange = (month: number) => {
        setViewMonth(month);
        loadMonthTiers(month, viewYear);
    };

    const handleYearChange = (year: number) => {
        setViewYear(year);
        loadMonthTiers(viewMonth, year);
    };

    const addTier = () => {
        setTiers(prev => [...prev, { min: 0, max: 0, rate: 0, note: '' }]);
    };

    const removeTier = (index: number) => {
        setTiers(prev => prev.filter((_, i) => i !== index));
    };

    const updateTier = (index: number, field: keyof typeof tiers[0], value: any) => {
        setTiers(prev => prev.map((t, i) => i === index ? { ...t, [field]: value } : t));
    };

    const handleSave = async () => {
        const sortedTiers = [...tiers].sort((a, b) => a.min - b.min);

        // Lưu trực tiếp vào sales_targets cho tháng đang xem
        // Delete then insert
        await supabase.from('sales_targets').delete()
            .eq('entity_type', 'user')
            .eq('entity_id', employee.id)
            .eq('period_month', viewMonth)
            .eq('period_year', viewYear);
        const { error } = await supabase.from('sales_targets').insert({
            entity_type: 'user',
            entity_id: employee.id,
            period_month: viewMonth,
            period_year: viewYear,
            target_amount: 0,
            commission_rate: 0,
            commission_tiers: sortedTiers
        });

        if (error) {
            alert('Lỗi lưu: ' + error.message);
            return;
        }

        alert(`Đã lưu cấu hình hoa hồng tháng ${viewMonth}/${viewYear} cho ${employee.full_name}`);

        // Nếu đang lưu cho tháng hiện tại của KPI Manager, cập nhật state cha
        if (viewMonth === initialMonth && viewYear === initialYear) {
            onSave({ ...employee, commission_tiers: sortedTiers });
        }
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black bg-opacity-40">
            <div className="bg-white rounded-lg w-full max-w-2xl shadow-xl animate-fade-in-up flex flex-col max-h-[80vh]">
                <div className="bg-indigo-600 text-white px-6 py-3 flex justify-between items-center rounded-t-lg">
                    <div>
                        <h3 className="text-lg font-bold">Cấu hình Hoa hồng: {employee.full_name}</h3>
                        {isProductionManager && <span className="text-xs bg-indigo-500 rounded px-2 py-0.5 text-indigo-100">Quản lý Sản xuất (Tính trên Tổng doanh thu)</span>}
                    </div>
                    <button onClick={onClose} className="hover:text-indigo-200"><i className="fa-solid fa-xmark"></i></button>
                </div>

                <div className="p-6 overflow-y-auto">
                    {/* Chọn tháng xem */}
                    <div className="flex items-center gap-3 mb-4 bg-gray-50 rounded-lg p-3 border">
                        <span className="text-sm text-gray-600 font-medium">Xem tháng:</span>
                        <div className="flex gap-1 flex-wrap">
                            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                <button
                                    key={m}
                                    onClick={() => handleMonthChange(m)}
                                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                                        viewMonth === m
                                            ? 'bg-indigo-600 text-white shadow-sm'
                                            : 'bg-white text-gray-600 hover:bg-indigo-50 border'
                                    }`}
                                >
                                    T{m}
                                </button>
                            ))}
                        </div>
                        <select
                            value={viewYear}
                            onChange={e => handleYearChange(parseInt(e.target.value))}
                            className="text-sm border rounded px-2 py-1 font-bold text-gray-700 outline-none"
                        >
                            {[2024, 2025, 2026, 2027, 2028, 2029, 2030].map(y => (
                                <option key={y} value={y}>{y}</option>
                            ))}
                        </select>
                        {loadingMonth && <i className="fa-solid fa-spinner fa-spin text-indigo-500 text-sm"></i>}
                    </div>

                    <div className="flex justify-between items-center mb-4">
                        <p className="text-sm text-gray-500 italic">Nhập các mốc Doanh số (Chưa VAT) và % thưởng.</p>
                        <button onClick={addTier} className="px-3 py-1.5 bg-green-600 text-white rounded hover:bg-green-700 text-sm font-medium">
                            <i className="fa-solid fa-plus"></i> Thêm mốc
                        </button>
                    </div>

                    <div className="border rounded-lg overflow-hidden">
                        <table className="w-full text-sm">
                            <thead className="bg-gray-100 border-b">
                                <tr>
                                    <th className="px-3 py-2 text-right">Từ (Chưa VAT)</th>
                                    <th className="px-3 py-2 center">-</th>
                                    <th className="px-3 py-2 text-right">Đến (Chưa VAT)</th>
                                    <th className="px-3 py-2 text-center">% Hoa hồng</th>
                                    <th className="px-3 py-2 text-center">Xóa</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y">
                                {tiers.map((tier, index) => (
                                    <tr key={index} className="hover:bg-gray-50">
                                        <td className="px-3 py-2">
                                            <input
                                                type="number"
                                                className="w-full border rounded px-2 py-1 text-right focus:ring-indigo-500 outline-none"
                                                value={tier.min}
                                                onChange={e => updateTier(index, 'min', parseFloat(e.target.value))}
                                            />
                                        </td>
                                        <td className="px-3 py-2 text-center text-gray-400"><i className="fa-solid fa-arrow-right"></i></td>
                                        <td className="px-3 py-2">
                                            <input
                                                type="number"
                                                className="w-full border rounded px-2 py-1 text-right focus:ring-indigo-500 outline-none"
                                                placeholder="∞"
                                                value={tier.max || ''}
                                                onChange={e => updateTier(index, 'max', e.target.value ? parseFloat(e.target.value) : 0)}
                                            />
                                        </td>
                                        <td className="px-3 py-2">
                                            <input
                                                type="number" step="0.1"
                                                className="w-full border rounded px-2 py-1 text-center font-bold text-indigo-600 focus:ring-indigo-500 outline-none"
                                                value={tier.rate}
                                                onChange={e => updateTier(index, 'rate', parseFloat(e.target.value))}
                                            />
                                        </td>
                                        <td className="px-3 py-2 text-center">
                                            <button onClick={() => removeTier(index)} className="text-red-400 hover:text-red-600">
                                                <i className="fa-solid fa-trash"></i>
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                                {tiers.length === 0 && (
                                    <tr>
                                        <td colSpan={5} className="py-8 text-center text-gray-400 italic">Chưa có cấu hình nào.</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                <div className="p-4 bg-gray-50 flex justify-end gap-3 border-t rounded-b-lg">
                    <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-200 rounded font-medium">Hủy</button>
                    <button onClick={handleSave} className="px-6 py-2 bg-indigo-600 text-white rounded font-bold hover:bg-indigo-700 shadow-sm">
                        Lưu Cấu Hình
                    </button>
                </div>
            </div>
        </div>
    );
};

export default KPIManager;
