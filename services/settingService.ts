import { supabase } from './supabaseClient';

export interface BankAccountConfig {
    bankId: string;   // e.g., 'MB', 'VCB'
    accountNo: string;
    accountName: string;
    template?: string; // e.g., 'compact', 'qr_only'
}

export interface BankSettings {
    vat: BankAccountConfig;
    nonVat: BankAccountConfig;
}

export const SETTING_KEYS = {
    BANK_CONFIG: 'bank_config',
    SALES_OVERTIME: 'sales_overtime_commission',
    PRODUCTION_MANAGER_TIER: 'production_manager_tier'
};

/** Mức sàn hệ số thưởng của Quản lý sản xuất (setup_production_tier_override.sql). */
export interface ProductionManagerTierConfig {
    min_pct: number;         // hệ số tối thiểu, vd 100 = ×100%
    effective_from: string;  // YYYY-MM-01: áp dụng từ tháng này trở đi
}

export const DEFAULT_PRODUCTION_MANAGER_TIER: ProductionManagerTierConfig = { min_pct: 100, effective_from: '2026-12-01' };

/** Cấu hình hoa hồng ngoài giờ NVKD (setup_sales_overtime.sql). Việc xét "ngoài giờ" nằm ở CSDL. */
export interface SalesOvertimeConfig {
    rate: number;            // % hoa hồng ngoài giờ, vd 3 = 3%
    effective_from: string;  // YYYY-MM-DD: đơn tạo trước ngày này không tính ngoài giờ
}

export const DEFAULT_SALES_OVERTIME: SalesOvertimeConfig = { rate: 3, effective_from: '2026-12-01' };

export interface Holiday {
    holiday_date: string; // YYYY-MM-DD
    name: string | null;
}

export const settingService = {
    async getSetting<T>(key: string): Promise<T | null> {
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', key)
            .single();

        if (error) {
            // Ignore "Row not found" error, return null
            if (error.code === 'PGRST116') return null;
            console.error(`Error fetching setting ${key}:`, error);
            return null;
        }

        return data?.value as T;
    },

    async saveSetting(key: string, value: any): Promise<void> {
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key,
                value,
                updated_at: new Date().toISOString()
            });

        if (error) {
            console.error(`Error saving setting ${key}:`, error);
            throw error;
        }
    },

    async getHolidays(): Promise<Holiday[]> {
        const { data, error } = await supabase
            .from('holidays')
            .select('holiday_date, name')
            .order('holiday_date', { ascending: false });
        if (error) {
            console.error('Error fetching holidays:', error);
            throw error;
        }
        return (data || []) as Holiday[];
    },

    async addHoliday(holidayDate: string, name: string): Promise<void> {
        const { error } = await supabase
            .from('holidays')
            .upsert({ holiday_date: holidayDate, name: name || null });
        if (error) {
            console.error('Error adding holiday:', error);
            throw error;
        }
    },

    async deleteHoliday(holidayDate: string): Promise<void> {
        const { error } = await supabase
            .from('holidays')
            .delete()
            .eq('holiday_date', holidayDate);
        if (error) {
            console.error('Error deleting holiday:', error);
            throw error;
        }
    }
};
