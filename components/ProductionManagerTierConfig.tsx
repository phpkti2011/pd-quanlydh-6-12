import React, { useEffect, useState } from 'react';
import {
    settingService,
    SETTING_KEYS,
    DEFAULT_PRODUCTION_MANAGER_TIER,
    ProductionManagerTierConfig as ManagerTierConfig
} from '../services/settingService';

/**
 * Mức sàn hệ số thưởng của Quản lý sản xuất (tab "Sản xuất" ở Thiết lập KPI).
 * Quy tắc tính nằm ở CSDL (staff_production_tier_pct), ở đây chỉ lưu hai con số.
 * Chỉ Admin ghi được (RLS app_settings).
 */
const ProductionManagerTierConfig: React.FC = () => {
    const [config, setConfig] = useState<ManagerTierConfig>(DEFAULT_PRODUCTION_MANAGER_TIER);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

    useEffect(() => {
        settingService.getSetting<ManagerTierConfig>(SETTING_KEYS.PRODUCTION_MANAGER_TIER)
            .then(saved => setConfig({ ...DEFAULT_PRODUCTION_MANAGER_TIER, ...(saved || {}) }));
    }, []);

    const save = async () => {
        const minPct = Number(config.min_pct);
        if (!Number.isFinite(minPct) || minPct < 0 || minPct > 300) {
            setMessage({ type: 'error', text: 'Mức tối thiểu phải từ 0 đến 300%.' });
            return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(config.effective_from)) {
            setMessage({ type: 'error', text: 'Chọn tháng bắt đầu áp dụng.' });
            return;
        }
        setBusy(true);
        setMessage(null);
        try {
            await settingService.saveSetting(SETTING_KEYS.PRODUCTION_MANAGER_TIER, {
                min_pct: minPct,
                effective_from: config.effective_from
            });
            setMessage({ type: 'ok', text: 'Đã lưu mức cố định của Quản lý sản xuất.' });
        } catch (e: any) {
            setMessage({ type: 'error', text: `Không lưu được (chỉ Admin được sửa): ${e?.message || e}` });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="mt-8 border border-teal-200 rounded-lg bg-teal-50/40 p-4">
            <h3 className="font-bold text-teal-700 flex items-center gap-2">
                <i className="fa-solid fa-user-tie"></i> Quản lý sản xuất: hệ số cố định
            </h3>
            <p className="text-xs text-gray-500 mt-1 mb-4">
                Công ty đạt mốc thấp hơn mức dưới đây thì Quản lý sản xuất vẫn nhận mức này; đạt mốc cao hơn thì nhận theo mốc.
                Dùng chung cho mọi tháng kể từ tháng bắt đầu áp dụng. Sửa mức này sẽ đổi số khi xem lại các tháng từ tháng đó.
            </p>

            <div className="flex flex-wrap items-end gap-4">
                <label className="text-sm text-gray-700">
                    <span className="block text-xs font-medium text-gray-500 mb-1">Hệ số tối thiểu (%)</span>
                    <input
                        type="number"
                        min={0}
                        max={300}
                        value={config.min_pct}
                        onChange={e => setConfig({ ...config, min_pct: e.target.value === '' ? 0 : Number(e.target.value) })}
                        className="w-28 border rounded px-2 py-1.5 text-right"
                    />
                </label>
                <label className="text-sm text-gray-700">
                    <span className="block text-xs font-medium text-gray-500 mb-1">Áp dụng từ tháng</span>
                    <input
                        type="month"
                        value={config.effective_from.slice(0, 7)}
                        onChange={e => setConfig({ ...config, effective_from: e.target.value ? `${e.target.value}-01` : '' })}
                        className="border rounded px-2 py-1.5"
                    />
                </label>
                <button
                    onClick={save}
                    disabled={busy}
                    className="px-4 py-1.5 rounded bg-teal-600 text-white font-medium hover:bg-teal-700 disabled:bg-gray-400"
                >
                    Lưu
                </button>
            </div>

            {message && (
                <div className={`mt-3 text-sm ${message.type === 'ok' ? 'text-green-700' : 'text-red-600'}`}>
                    {message.text}
                </div>
            )}
        </div>
    );
};

export default ProductionManagerTierConfig;
