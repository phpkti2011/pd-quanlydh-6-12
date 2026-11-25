import React, { useEffect, useState } from 'react';
import {
    settingService,
    SETTING_KEYS,
    DEFAULT_SALES_OVERTIME,
    SalesOvertimeConfig as OvertimeConfig,
    Holiday
} from '../services/settingService';

/**
 * Cấu hình hoa hồng ngoài giờ của NVKD (tab "Kinh doanh" ở Thiết lập KPI).
 * - % hoa hồng ngoài giờ + ngày bắt đầu áp dụng: lưu ở app_settings.
 * - Ngày lễ: bảng holidays.
 * Việc xét một đơn có phải ngoài giờ hay không nằm ở CSDL (is_sales_overtime), không tính ở đây.
 * Chỉ Admin ghi được (RLS); người khác bấm lưu sẽ nhận thông báo lỗi.
 */
const SalesOvertimeConfig: React.FC = () => {
    const [config, setConfig] = useState<OvertimeConfig>(DEFAULT_SALES_OVERTIME);
    const [holidays, setHolidays] = useState<Holiday[]>([]);
    const [newDate, setNewDate] = useState('');
    const [newName, setNewName] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

    const load = async () => {
        try {
            const saved = await settingService.getSetting<OvertimeConfig>(SETTING_KEYS.SALES_OVERTIME);
            setConfig({ ...DEFAULT_SALES_OVERTIME, ...(saved || {}) });
            setHolidays(await settingService.getHolidays());
        } catch (e: any) {
            setMessage({ type: 'error', text: `Không tải được cấu hình ngoài giờ (đã chạy setup_sales_overtime.sql chưa?): ${e?.message || e}` });
        }
    };

    useEffect(() => {
        load();
    }, []);

    const saveConfig = async () => {
        const rate = Number(config.rate);
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
            setMessage({ type: 'error', text: '% hoa hồng ngoài giờ phải từ 0 đến 100.' });
            return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(config.effective_from)) {
            setMessage({ type: 'error', text: 'Chọn ngày bắt đầu áp dụng.' });
            return;
        }
        setBusy(true);
        setMessage(null);
        try {
            await settingService.saveSetting(SETTING_KEYS.SALES_OVERTIME, { rate, effective_from: config.effective_from });
            setMessage({ type: 'ok', text: 'Đã lưu cấu hình ngoài giờ.' });
        } catch (e: any) {
            setMessage({ type: 'error', text: `Không lưu được (chỉ Admin được sửa): ${e?.message || e}` });
        } finally {
            setBusy(false);
        }
    };

    const addHoliday = async () => {
        if (!newDate) {
            setMessage({ type: 'error', text: 'Chọn ngày lễ cần thêm.' });
            return;
        }
        setBusy(true);
        setMessage(null);
        try {
            await settingService.addHoliday(newDate, newName.trim());
            setNewDate('');
            setNewName('');
            setHolidays(await settingService.getHolidays());
        } catch (e: any) {
            setMessage({ type: 'error', text: `Không thêm được ngày lễ (chỉ Admin được sửa): ${e?.message || e}` });
        } finally {
            setBusy(false);
        }
    };

    const removeHoliday = async (date: string) => {
        setBusy(true);
        setMessage(null);
        try {
            await settingService.deleteHoliday(date);
            setHolidays(await settingService.getHolidays());
        } catch (e: any) {
            setMessage({ type: 'error', text: `Không xoá được ngày lễ (chỉ Admin được sửa): ${e?.message || e}` });
        } finally {
            setBusy(false);
        }
    };

    const formatDate = (d: string) => d.split('-').reverse().join('/');

    return (
        <div className="mt-8 border border-orange-200 rounded-lg bg-orange-50/40 p-4">
            <h3 className="font-bold text-orange-700 flex items-center gap-2">
                <i className="fa-solid fa-moon"></i> Hoa hồng ngoài giờ
            </h3>
            <p className="text-xs text-gray-500 mt-1 mb-4">
                Đơn được tạo từ 19h đến 8h sáng hôm sau, vào Chủ nhật hoặc ngày lễ <strong>và được Admin duyệt</strong> (nút trên thẻ đơn
                hàng hoặc mục "BC Ngoài giờ"): NVKD được cộng thêm % dưới đây trên doanh số chưa VAT của chính đơn đó. Đơn đã duyệt vẫn tính
                vào doanh số cá nhân để xác định mốc hoa hồng, nhưng không nằm trong quỹ thưởng nhóm. Đơn chưa duyệt chạy như đơn thường.
                Áp dụng cho mọi tháng, không phải theo từng tháng.
            </p>

            <div className="flex flex-wrap items-end gap-4">
                <label className="text-sm text-gray-700">
                    <span className="block text-xs font-medium text-gray-500 mb-1">% hoa hồng ngoài giờ</span>
                    <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={config.rate}
                        onChange={e => setConfig({ ...config, rate: e.target.value === '' ? 0 : Number(e.target.value) })}
                        className="w-28 border rounded px-2 py-1.5 text-right"
                    />
                </label>
                <label className="text-sm text-gray-700">
                    <span className="block text-xs font-medium text-gray-500 mb-1">Áp dụng cho đơn tạo từ ngày</span>
                    <input
                        type="date"
                        value={config.effective_from}
                        onChange={e => setConfig({ ...config, effective_from: e.target.value })}
                        className="border rounded px-2 py-1.5"
                    />
                </label>
                <button
                    onClick={saveConfig}
                    disabled={busy}
                    className="px-4 py-1.5 rounded bg-orange-600 text-white font-medium hover:bg-orange-700 disabled:bg-gray-400"
                >
                    Lưu
                </button>
            </div>

            <div className="mt-6">
                <h4 className="text-sm font-bold text-gray-700 mb-2">Ngày lễ (cả ngày tính là ngoài giờ)</h4>
                <div className="flex flex-wrap items-end gap-2 mb-3">
                    <input
                        type="date"
                        value={newDate}
                        onChange={e => setNewDate(e.target.value)}
                        className="border rounded px-2 py-1.5 text-sm"
                    />
                    <input
                        type="text"
                        placeholder="Tên (vd Quốc khánh)"
                        value={newName}
                        onChange={e => setNewName(e.target.value)}
                        className="border rounded px-2 py-1.5 text-sm w-56"
                    />
                    <button
                        onClick={addHoliday}
                        disabled={busy}
                        className="px-3 py-1.5 rounded bg-white border border-orange-300 text-orange-700 text-sm font-medium hover:bg-orange-100 disabled:opacity-50"
                    >
                        <i className="fa-solid fa-plus mr-1"></i>Thêm ngày lễ
                    </button>
                </div>

                {holidays.length === 0 ? (
                    <div className="text-xs text-gray-400 italic">Chưa có ngày lễ nào. Chủ nhật luôn được tính là ngoài giờ, không cần thêm.</div>
                ) : (
                    <ul className="divide-y border rounded bg-white text-sm max-h-48 overflow-y-auto">
                        {holidays.map(h => (
                            <li key={h.holiday_date} className="flex items-center justify-between px-3 py-1.5">
                                <span>
                                    <span className="font-medium text-gray-800">{formatDate(h.holiday_date)}</span>
                                    {h.name && <span className="ml-2 text-gray-500">{h.name}</span>}
                                </span>
                                <button
                                    onClick={() => removeHoliday(h.holiday_date)}
                                    disabled={busy}
                                    className="text-red-500 hover:text-red-700 disabled:opacity-50"
                                    title="Xoá ngày lễ"
                                >
                                    <i className="fa-solid fa-trash"></i>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {message && (
                <div className={`mt-3 text-sm ${message.type === 'ok' ? 'text-green-700' : 'text-red-600'}`}>
                    {message.text}
                </div>
            )}
        </div>
    );
};

export default SalesOvertimeConfig;
