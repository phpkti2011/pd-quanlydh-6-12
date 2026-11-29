import React, { useState } from 'react';
import { Order } from '../types';
import { orderService } from '../services/orderService';
import { formatDateTime } from '../utils/dateFormatter';

/**
 * Duyệt hoa hồng NGOÀI GIỜ cho đơn (xem setup_sales_overtime.sql).
 * Chỉ hiện với đơn tạo ngoài giờ (order.overtime do CSDL gắn vào, không tự tính ở đây).
 * - Admin và NVKD: thấy nhãn "Ngoài giờ · Chưa duyệt / Đã duyệt".
 * - Admin: thêm nút Duyệt / Bỏ duyệt. Quyền thật nằm ở CSDL (RPC set_order_overtime_approval).
 * Duyệt hay không chỉ quyết định đơn có được cộng hoa hồng ngoài giờ hay không;
 * đơn chưa duyệt vẫn chạy và tính doanh số như đơn thường.
 */
export const canApproveOvertime = (role?: string) => ['Admin', 'admin'].includes(role || '');
export const canSeeOvertime = (role?: string) => ['Admin', 'admin', 'NhanVienKinhDoanh'].includes(role || '');

interface Props {
    order: Order;
    canApprove: boolean;
    onChanged: () => void;
    compact?: boolean;
}

const OvertimeApprovalControl: React.FC<Props> = ({ order, canApprove, onChanged, compact }) => {
    const [saving, setSaving] = useState(false);
    const info = order.overtime;
    if (!info) return null;

    const toggle = async (approved: boolean) => {
        setSaving(true);
        try {
            await orderService.setOvertimeApproval(order.id, approved);
            onChanged();
        } catch (e) {
            alert('Không cập nhật được duyệt ngoài giờ: ' + (e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const box = compact ? 'mt-1 p-1.5 text-[11px]' : 'mt-2 p-2 text-xs';
    const btn = compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm';

    return (
        <div
            className={`${box} rounded border flex items-center gap-2 ${info.is_approved ? 'border-orange-300 bg-orange-50 text-orange-900' : 'border-gray-300 bg-gray-50 text-gray-700'}`}
            onClick={(e) => e.stopPropagation()}
        >
            <i className={`fa-solid ${info.is_approved ? 'fa-moon text-orange-500' : 'fa-hourglass-half text-gray-400'}`}></i>
            <div className="flex-1 min-w-0">
                <div className="font-bold">
                    Đơn tạo ngoài giờ · {info.is_approved ? 'Đã duyệt' : 'Chưa duyệt'}
                </div>
                <div className="text-[11px] opacity-80">
                    {info.is_approved
                        ? `Được cộng hoa hồng ngoài giờ${info.approved_by_name ? ` · ${info.approved_by_name}` : ''}${info.approved_at ? ` · ${formatDateTime(info.approved_at)}` : ''}`
                        : 'Tính như đơn thường, chưa được cộng hoa hồng ngoài giờ'}
                </div>
            </div>
            {canApprove && (
                <button
                    type="button"
                    onClick={() => toggle(!info.is_approved)}
                    disabled={saving}
                    className={`shrink-0 ${btn} rounded font-bold transition-colors disabled:opacity-50 ${info.is_approved
                        ? 'bg-white border border-gray-300 text-gray-700 hover:bg-gray-100'
                        : 'bg-green-600 text-white hover:bg-green-700'}`}
                >
                    <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : info.is_approved ? 'fa-rotate-left' : 'fa-check'} mr-1`}></i>
                    {info.is_approved ? 'Bỏ duyệt' : 'Duyệt ngoài giờ'}
                </button>
            )}
        </div>
    );
};

export default OvertimeApprovalControl;
