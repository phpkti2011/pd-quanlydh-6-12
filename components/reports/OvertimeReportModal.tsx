import React, { useState, useEffect, useMemo } from 'react';
import { orderService, OvertimeReportRow } from '../../services/orderService';
import { settingService, SETTING_KEYS, DEFAULT_SALES_OVERTIME, SalesOvertimeConfig } from '../../services/settingService';
import { formatDateTime } from '../../utils/dateFormatter';

/**
 * Báo cáo đơn tạo NGOÀI GIỜ (xem setup_sales_overtime.sql): danh sách các đơn tạo từ 19h
 * đến 8h sáng hôm sau, Chủ nhật hoặc ngày lễ trong tháng, để Admin duyệt hoa hồng ngoài giờ.
 * Đơn chưa duyệt vẫn chạy như đơn thường; chỉ đơn ĐÃ DUYỆT được cộng % ngoài giờ.
 * Việc xét đơn nào là ngoài giờ do CSDL quyết định, không tính ở đây.
 */
interface Props {
    isOpen: boolean;
    onClose: () => void;
    /** Chỉ Admin được duyệt / bỏ duyệt (quyền thật nằm ở CSDL) */
    canApprove: boolean;
    /** Mở đơn ở màn chính */
    onOpenOrder?: (ref: { id: string; order_code: string }) => void;
}

type Filter = 'all' | 'pending' | 'approved';

const fmt = (n: number) => (n || 0).toLocaleString('vi-VN') + 'đ';
const pad = (n: number) => String(n).padStart(2, '0');

const OvertimeReportModal: React.FC<Props> = ({ isOpen, onClose, canApprove, onOpenOrder }) => {
    const now = new Date();
    const [month, setMonth] = useState<number>(now.getMonth() + 1);
    const [year, setYear] = useState<number>(now.getFullYear());
    const [rows, setRows] = useState<OvertimeReportRow[]>([]);
    const [rate, setRate] = useState<number>(DEFAULT_SALES_OVERTIME.rate);
    const [filter, setFilter] = useState<Filter>('pending');
    const [loading, setLoading] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const fetchData = async () => {
        setLoading(true);
        setError(null);
        try {
            const lastDay = new Date(year, month, 0).getDate();
            const start = `${year}-${pad(month)}-01`;
            const end = `${year}-${pad(month)}-${pad(lastDay)}`;
            const [list, cfg] = await Promise.all([
                orderService.getOvertimeReport(start, end),
                settingService.getSetting<SalesOvertimeConfig>(SETTING_KEYS.SALES_OVERTIME).catch(() => null),
            ]);
            setRows(list);
            setRate(Number(cfg?.rate ?? DEFAULT_SALES_OVERTIME.rate));
        } catch (e: any) {
            console.error('Load overtime report failed', e);
            setError(e?.message || 'Không tải được báo cáo đơn ngoài giờ (đã chạy setup_sales_overtime.sql chưa?)');
            setRows([]);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!isOpen) return;
        fetchData();
    }, [isOpen, month, year]);

    const toggle = async (row: OvertimeReportRow) => {
        setBusyId(row.order_id);
        try {
            await orderService.setOvertimeApproval(row.order_id, !row.is_approved);
            await fetchData();
        } catch (e: any) {
            alert('Không cập nhật được duyệt ngoài giờ: ' + (e?.message || e));
        } finally {
            setBusyId(null);
        }
    };

    const stats = useMemo(() => {
        const approved = rows.filter(r => r.is_approved);
        const pending = rows.filter(r => !r.is_approved);
        const approvedSales = approved.reduce((s, r) => s + r.total_amount_pre_vat, 0);
        const pendingSales = pending.reduce((s, r) => s + r.total_amount_pre_vat, 0);
        return {
            total: rows.length,
            approved: approved.length,
            pending: pending.length,
            approvedComm: Math.round(approvedSales * rate / 100),
            pendingComm: Math.round(pendingSales * rate / 100),
        };
    }, [rows, rate]);

    const shown = useMemo(
        () => rows.filter(r => filter === 'all' || (filter === 'approved' ? r.is_approved : !r.is_approved)),
        [rows, filter]
    );

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-7xl p-6 relative max-h-[95vh] overflow-y-auto flex flex-col">
                <button onClick={onClose} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
                    <i className="fa-solid fa-times text-xl"></i>
                </button>

                <h2 className="text-2xl font-bold mb-2 text-orange-600 flex items-center">
                    <i className="fa-solid fa-moon mr-3"></i>
                    Đơn Tạo Ngoài Giờ
                </h2>
                <p className="text-xs text-gray-500 mb-4">
                    Đơn tạo từ 19h đến 8h sáng hôm sau, Chủ nhật hoặc ngày lễ. Đơn <strong>đã duyệt</strong> được cộng {rate}% doanh số chưa VAT cho NVKD;
                    đơn chưa duyệt vẫn chạy bình thường như đơn thường.
                </p>

                {/* Bộ lọc */}
                <div className="flex flex-col md:flex-row justify-between items-center mb-4 gap-4 bg-gray-50 p-3 rounded">
                    <div className="flex items-center gap-2">
                        <label className="font-semibold text-gray-700 whitespace-nowrap"><i className="fa-solid fa-calendar-days mr-1"></i> Tháng:</label>
                        <select
                            className="border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500"
                            value={month}
                            onChange={(e) => setMonth(Number(e.target.value))}
                        >
                            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                <option key={m} value={m}>Tháng {m}</option>
                            ))}
                        </select>
                        <select
                            className="border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500"
                            value={year}
                            onChange={(e) => setYear(Number(e.target.value))}
                        >
                            {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                <option key={y} value={y}>{y}</option>
                            ))}
                        </select>
                    </div>
                    <div className="flex items-center gap-1 text-sm">
                        {([['pending', 'Chưa duyệt'], ['approved', 'Đã duyệt'], ['all', 'Tất cả']] as [Filter, string][]).map(([key, label]) => (
                            <button
                                key={key}
                                onClick={() => setFilter(key)}
                                className={`px-3 py-1.5 rounded-full font-medium border transition-colors ${filter === key ? 'bg-orange-600 text-white border-orange-600' : 'bg-white text-gray-600 border-gray-300 hover:bg-orange-50'}`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    <button onClick={fetchData} className="px-4 py-2 bg-gray-200 text-gray-700 rounded hover:bg-gray-300 transition">
                        <i className={`fa-solid fa-sync mr-1 ${loading ? 'fa-spin' : ''}`}></i> Làm mới
                    </button>
                </div>

                {error && (
                    <div className="mb-4 p-3 rounded bg-red-50 border border-red-200 text-red-700 text-sm">
                        <i className="fa-solid fa-triangle-exclamation mr-1"></i> {error}
                    </div>
                )}

                {/* Thẻ số liệu */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-2">
                    <div className="bg-orange-50 p-4 rounded-lg border border-orange-100 flex flex-col justify-center items-center shadow-sm">
                        <span className="text-orange-800 font-medium text-sm uppercase tracking-wider">Đơn ngoài giờ</span>
                        <span className="text-3xl font-bold text-orange-600 mt-1">{stats.total}</span>
                        <span className="text-xs text-orange-700/70 mt-1">{stats.approved} đã duyệt · {stats.pending} chưa duyệt</span>
                    </div>
                    <div className="bg-green-50 p-4 rounded-lg border border-green-100 flex flex-col justify-center items-center shadow-sm">
                        <span className="text-green-800 font-medium text-sm uppercase tracking-wider">Hoa hồng đã duyệt</span>
                        <span className="text-3xl font-bold text-green-600 mt-1">{fmt(stats.approvedComm)}</span>
                        <span className="text-xs text-green-700/70 mt-1">{rate}% doanh số chưa VAT các đơn đã duyệt</span>
                    </div>
                    <div className="bg-gray-50 p-4 rounded-lg border border-gray-200 flex flex-col justify-center items-center shadow-sm">
                        <span className="text-gray-700 font-medium text-sm uppercase tracking-wider">Nếu duyệt hết số còn lại</span>
                        <span className="text-3xl font-bold text-gray-600 mt-1">{fmt(stats.pendingComm)}</span>
                        <span className="text-xs text-gray-500 mt-1">{stats.pending} đơn chưa duyệt</span>
                    </div>
                </div>

                <div className="text-xs text-gray-500 mb-4">
                    <i className="fa-solid fa-circle-info mr-1"></i>
                    Tháng {month}/{year} · lọc theo ngày <strong>tạo</strong> đơn · hoa hồng được tính vào tháng của <strong>ngày hoàn thành</strong> · bấm mã đơn để mở ở màn chính
                </div>

                {/* Bảng */}
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-16 text-gray-400">
                        <i className="fa-solid fa-spinner fa-spin text-3xl mb-3"></i>
                        <div>Đang tải dữ liệu...</div>
                    </div>
                ) : (
                    <div className="overflow-x-auto border border-gray-200 rounded-lg">
                        <table className="w-full text-sm">
                            <thead className="bg-gray-50 border-b border-gray-200">
                                <tr>
                                    <th className="px-3 py-2.5 text-left text-xs font-bold text-gray-500 uppercase">Mã đơn</th>
                                    <th className="px-3 py-2.5 text-left text-xs font-bold text-gray-500 uppercase">Khách hàng</th>
                                    <th className="px-3 py-2.5 text-left text-xs font-bold text-gray-500 uppercase">NVKD</th>
                                    <th className="px-3 py-2.5 text-left text-xs font-bold text-gray-500 uppercase">Giờ tạo đơn</th>
                                    <th className="px-3 py-2.5 text-right text-xs font-bold text-gray-500 uppercase">DS chưa VAT</th>
                                    <th className="px-3 py-2.5 text-right text-xs font-bold text-gray-500 uppercase">HH ngoài giờ ({rate}%)</th>
                                    <th className="px-3 py-2.5 text-center text-xs font-bold text-gray-500 uppercase">Đơn</th>
                                    <th className="px-3 py-2.5 text-left text-xs font-bold text-gray-500 uppercase">Ngày xong</th>
                                    <th className="px-3 py-2.5 text-center text-xs font-bold text-gray-500 uppercase">Duyệt</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {shown.length === 0 ? (
                                    <tr>
                                        <td colSpan={9} className="px-3 py-10 text-center text-gray-400 italic">
                                            {rows.length === 0 ? 'Tháng này không có đơn nào tạo ngoài giờ.' : 'Không có đơn nào ở bộ lọc này.'}
                                        </td>
                                    </tr>
                                ) : shown.map(r => (
                                    <tr key={r.order_id} className="hover:bg-orange-50/40">
                                        <td className="px-3 py-2">
                                            <button
                                                type="button"
                                                onClick={() => onOpenOrder?.({ id: r.order_id, order_code: r.order_code })}
                                                className="font-mono font-bold text-orange-700 hover:underline"
                                            >
                                                {r.order_code}
                                            </button>
                                        </td>
                                        <td className="px-3 py-2 text-gray-700">{r.customer_name || 'Vãng lai'}</td>
                                        <td className="px-3 py-2 text-gray-700">{r.sales_rep_name || ''}</td>
                                        <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                                        <td className="px-3 py-2 text-right font-medium text-gray-800">{fmt(r.total_amount_pre_vat)}</td>
                                        <td className={`px-3 py-2 text-right font-medium ${r.is_approved ? 'text-green-700' : 'text-gray-400'}`}>
                                            {fmt(Math.round(r.total_amount_pre_vat * rate / 100))}
                                        </td>
                                        <td className="px-3 py-2 text-center">
                                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${r.order_status === 'HoanThanh' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                                                {r.order_status === 'HoanThanh' ? 'Hoàn thành' : 'Đang làm'}
                                            </span>
                                        </td>
                                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{r.completed_at ? formatDateTime(r.completed_at) : '-'}</td>
                                        <td className="px-3 py-2 text-center whitespace-nowrap">
                                            {r.is_approved ? (
                                                <span className="inline-flex flex-col items-center">
                                                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-orange-100 text-orange-700">Đã duyệt</span>
                                                    {r.approved_by_name && <span className="text-[10px] text-gray-400 mt-0.5">{r.approved_by_name}</span>}
                                                </span>
                                            ) : (
                                                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-gray-100 text-gray-500">Chưa duyệt</span>
                                            )}
                                            {canApprove && (
                                                <button
                                                    type="button"
                                                    onClick={() => toggle(r)}
                                                    disabled={busyId === r.order_id}
                                                    className={`ml-2 px-2.5 py-1 rounded text-xs font-bold transition-colors disabled:opacity-50 ${r.is_approved
                                                        ? 'bg-white border border-gray-300 text-gray-600 hover:bg-gray-100'
                                                        : 'bg-green-600 text-white hover:bg-green-700'}`}
                                                >
                                                    <i className={`fa-solid ${busyId === r.order_id ? 'fa-spinner fa-spin' : r.is_approved ? 'fa-rotate-left' : 'fa-check'} mr-1`}></i>
                                                    {r.is_approved ? 'Bỏ duyệt' : 'Duyệt'}
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
};

export default OvertimeReportModal;
