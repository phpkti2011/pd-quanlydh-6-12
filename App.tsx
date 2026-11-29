
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useDebounce } from './hooks/useDebounce';
import { COLORS, REWORK_TAB, SAMPLE_WAITING_TAB, SAMPLE_APPROVED_TAB } from './constants';
import { isAwaitingApprovalAtPrint, isSampleApprovedAtPrint } from './utils/sampleApproval';
import { orderService, buildReworkDraft } from './services/orderService';
import { buildTabCounts, prevMonthLabel } from './utils/tabCounts';
import { getSubTabs, isTaskDone } from './utils/tabFilters';
import { supabase } from './services/supabaseClient';
import { authService } from './services/auth';
import { Order, OrderOvertimeInfo, OrderStatus } from './types';
import Dashboard from './components/Dashboard';
import OrderList from './components/OrderList';
import OrderCard from './components/OrderCard';
import StatusTabs from './components/StatusTabs';
import OrderModal from './components/OrderModal';
import CustomerManager from './components/reports/CustomerManager';
import FinancialReport from './components/reports/FinancialReport';
import SalesCommissionModal from './components/reports/SalesCommissionModal';
import StaffCommissionModal from './components/reports/StaffCommissionModal';
import Login from './components/Login';
import ResetPassword from './components/ResetPassword';
import EmployeeManager from './components/EmployeeManager';
import KPIManager from './components/KPIManager'; // Import KPIManager
import ActivityReportModal from './components/reports/ActivityReportModal';
import PerformanceStatsModal from './components/reports/PerformanceStatsModal';
import SalesEvaluationModal from './components/reports/SalesEvaluationModal';
import DebtReportModal from './components/reports/DebtReportModal';
import DailyReportModal from './components/reports/DailyReportModal';
import VersionManager from './components/VersionManager';
import CollectionReportModal from './components/reports/CollectionReportModal';
import ActivityLogModal from './components/reports/ActivityLogModal';
import CustomerReportModal from './components/reports/CustomerReportModal';
import CustomerRevenueModal from './components/reports/CustomerRevenueModal';
import ReworkReportModal from './components/reports/ReworkReportModal';
import OvertimeReportModal from './components/reports/OvertimeReportModal';
import { canApproveOvertime, canSeeOvertime } from './components/OvertimeApprovalControl';
import TransferCodeLookupModal from './components/reports/TransferCodeLookupModal';
import TrackingPage from './components/TrackingPage';

import { AISettingsModal } from './components/AISettingsModal';
import AccountSettingsModal from './components/AccountSettingsModal';

import { AIChatBot } from './components/AIChatBot';
import { DashboardAlerts } from './components/DashboardAlerts';
import { useOrderSubscription } from './hooks/useOrderSubscription';
import { NotificationBell } from './components/NotificationBell';

const App: React.FC = () => {
  const [session, setSession] = useState<any>(null);
  const [userRole, setUserRole] = useState<string>('');
  const [userProfile, setUserProfile] = useState<any>(null);

  // Tracking State
  const [trackingCode, setTrackingCode] = useState<string | null>(null);

  const [currentTab, setTab] = useState("Tất cả"); // Legacy Status Tab
  const [currentSubTab, setCurrentSubTab] = useState<string>(''); // New Sub-tab State
  // Đổi tab và chọn sẵn nút con trong CÙNG một lần render, để truy vấn không chạy
  // với nút con của tab cũ.
  const setCurrentTab = (tab: string) => {
    if (tab === currentTab) return;
    setTab(tab);
    setCurrentSubTab(getSubTabs(tab)[0] || '');
  };
  // Số trên các nút con, đếm ở máy chủ. Ghi kèm tab để không hiện nhầm số của tab trước.
  const [subTabData, setSubTabData] = useState<{ tab: string; counts: Record<string, number> }>({ tab: '', counts: {} });
  // Chống kết quả cũ đè kết quả mới: chỉ bỏ khi bộ lọc đã đổi (latestKey) hoặc đã
  // hiện kết quả của lần tải sau đó (applied*). Không bắt người dùng đợi lần tải cuối.
  const fetchSeq = useRef(0);
  const latestKey = useRef('');
  const appliedList = useRef(0);
  const appliedCounts = useRef(0);
  // Danh sách đã xem (theo bộ lọc + trang): quay lại thì hiện ngay rồi tải bản mới
  const listCache = useRef(new Map<string, { orders: Order[]; total: number }>());
  const shownKey = useRef(''); // bộ lọc + trang của danh sách đang hiện
  // Thông tin ngoài giờ tải sau danh sách, giữ lại để khung không nhấp nháy
  const [overtimeMap, setOvertimeMap] = useState<Map<string, OrderOvertimeInfo>>(new Map());
  const overtimeSeq = useRef(0);
  const [viewMode, setViewMode] = useState<'list' | 'board'>('board');
  const [orders, setOrders] = useState<Order[]>([]);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);
  const ITEMS_PER_PAGE = 50;

  // Stats temporarily disabled or need new service
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({});
  // Số đơn tháng LIỀN TRƯỚC còn chưa xong, hiện thành số xanh trên tab
  const [carryOverCounts, setCarryOverCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);

  // Modals State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  // Đang tạo đơn sản xuất lại cho đơn gốc nào (null = tạo/sửa đơn thường).
  // nextCode chỉ để hiện trước trong form; mã thật do trigger CSDL sinh khi lưu.
  const [reworkOf, setReworkOf] = useState<{ id: string; order_code: string; nextCode: string } | null>(null);
  const [isReworkReportOpen, setIsReworkReportOpen] = useState(false);
  const [isOvertimeReportOpen, setIsOvertimeReportOpen] = useState(false);
  const [isTransferLookupOpen, setIsTransferLookupOpen] = useState(false);
  const [isCustomerManagerOpen, setIsCustomerManagerOpen] = useState(false);
  const [isFinancialReportOpen, setIsFinancialReportOpen] = useState(false);
  const [isSalesCommOpen, setIsSalesCommOpen] = useState(false);
  const [isStaffCommOpen, setIsStaffCommOpen] = useState(false);
  const [isEmployeeManagerOpen, setIsEmployeeManagerOpen] = useState(false); // Add Employee Manager State
  const [isKPIManagerOpen, setIsKPIManagerOpen] = useState(false); // Add KPI Manager State
  const [isActivityReportOpen, setIsActivityReportOpen] = useState(false);
  const [isPerformanceStatsOpen, setIsPerformanceStatsOpen] = useState(false);
  const [isSalesEvalOpen, setIsSalesEvalOpen] = useState(false);
  const [isDebtReportOpen, setIsDebtReportOpen] = useState(false);
  const [isDailyReportOpen, setIsDailyReportOpen] = useState(false);
  const [isCollectionReportOpen, setIsCollectionReportOpen] = useState(false);
  const [isActivityLogOpen, setIsActivityLogOpen] = useState(false);
  const [isCustomerReportOpen, setIsCustomerReportOpen] = useState(false);
  const [isCustomerRevenueOpen, setIsCustomerRevenueOpen] = useState(false);

  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false); // Mobile Action Menu Toggle

  const [isAISettingsOpen, setIsAISettingsOpen] = useState(false);
  const [isAccountSettingsOpen, setIsAccountSettingsOpen] = useState(false);
  // Filters State
  // Filters State
  // Đọc ?search= từ URL nếu mở từ notification
  const [searchTerm, setSearchTerm] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('search') || '';
  });
  const debouncedSearchTerm = useDebounce(searchTerm, 500);

  // Lắng nghe message từ Service Worker (khi click notification)
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'SEARCH_ORDER' && event.data.orderCode) {
        setSearchTerm(event.data.orderCode);
      }
    };
    navigator.serviceWorker?.addEventListener('message', handler);
    return () => navigator.serviceWorker?.removeEventListener('message', handler);
  }, []);

  const [fromDate, setFromDate] = useState(''); // YYYY-MM-DD
  const [toDate, setToDate] = useState('');     // YYYY-MM-DD
  const [selectedSalesRep, setSelectedSalesRep] = useState('all');
  const [startSort, setSortOrder] = useState('newest'); // newest, oldest, value_desc
  const [paymentVerifyStatus, setPaymentVerifyStatus] = useState('all'); // all, verified, pending

  const [salesRepsList, setSalesRepsList] = useState<any[]>([]);

  // Month Filter State (default = current month)
  const now = new Date();
  const [orderMonth, setOrderMonth] = useState(now.getMonth() + 1); // 1-12
  const [orderYear, setOrderYear] = useState(now.getFullYear());
  // Hiện kèm đơn tháng liền trước chưa xong vào danh sách của tháng đang chọn
  const [includeCarryOver, setIncludeCarryOver] = useState(false);

  // Fetch Sales Reps on Mount
  useEffect(() => {
    authService.getAllSalesReps().then(reps => setSalesRepsList(reps));
  }, []);

  const [historyOrderCode, setHistoryOrderCode] = useState<string | undefined>(undefined);

  // Realtime Subscription (Auto-enabled)
  useOrderSubscription({
    userId: session?.user?.id,
    onNewOrder: () => {
      reloadOrders(currentPage);
    }
  });

  // Auth Effect
  useEffect(() => {
    // 1. Check for Tracking Code first (Public Access)
    const params = new URLSearchParams(window.location.search);
    const code = params.get('tracking_code');
    if (code) {
      setTrackingCode(code);
      return; // Stop auth flow if tracking code is present
    }

    // Check active session
    authService.getSession().then(session => {
      setSession(session);
      if (session?.user) {
        authService.getUserProfile(session.user.id).then(async profile => {
          if (profile) {
            // deleted_at = đã nghỉ việc (xoá mềm). Hàm admin_delete_user đặt cả
            // is_locked lẫn deleted_at, kiểm tra cả hai cho chắc.
            if (profile.is_locked || profile.deleted_at) {
              alert(profile.deleted_at
                ? "Tài khoản của bạn đã ngừng hoạt động. Vui lòng liên hệ Admin."
                : "Tài khoản của bạn đã bị KHÓA. Vui lòng liên hệ Admin.");
              await authService.signOut();
              setSession(null);
              return;
            }
            setUserRole(profile.role || '');
            setUserProfile(profile);
          }
        });
      }
    });

    // Listen for changes
    if (supabase) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        setSession(session);
        if (session?.user) {
          authService.getUserProfile(session.user.id).then(async profile => {
            if (profile) {
              if (profile.is_locked) {
                alert("Tài khoản của bạn đã bị KHÓA. Vui lòng liên hệ Admin.");
                await authService.signOut();
                setSession(null);
                return;
              }
              setUserRole(profile.role || '');
              setUserProfile(profile);
            }
          });
        } else {
          setUserRole('');
          setUserProfile(null);
        }
      });
      return () => subscription.unsubscribe();
    }
  }, []);

  // Fetch Data Wrapper
  const refreshOrders = async (page = 1) => {
    if (!session) return;
    const seq = ++fetchSeq.current;
    const filters = {
      searchTerm,
      fromDate,
      toDate,
      paymentVerifyStatus,
      sortOrder: startSort,
      filterMonth: orderMonth,
      filterYear: orderYear,
      includeCarryOver,
    };
    const key = JSON.stringify([session.user?.id, currentTab, currentSubTab, selectedSalesRep, filters]);
    latestKey.current = key;
    setLoading(true);

    // Đổi tab / bộ lọc / trang: có bản đã xem thì hiện ngay; bộ lọc chưa xem lần nào
    // thì để khung chờ, không hiện nhầm đơn của bộ lọc cũ.
    const wanted = `${key}|${page}`;
    if (wanted !== shownKey.current) {
      const cached = listCache.current.get(wanted);
      if (cached) {
        shownKey.current = wanted;
        setOrders(cached.orders);
        setTotalOrders(cached.total);
        setCurrentPage(page);
      } else if (!shownKey.current.startsWith(`${key}|`)) {
        shownKey.current = '';
        setOrders([]);
        setTotalOrders(0);
      }
    }

    // 1. Fetch Paginated Orders with Sales Rep Filter AND Status (Server-side)
    const loadList = async () => {
      const fetchPage = (p: number) => orderService.getOrders(currentTab, p, ITEMS_PER_PAGE, selectedSalesRep, {
        ...filters,
        subTab: currentSubTab,
        activeOnly: true,
      });

      let shownPage = page;
      let result: { data: Order[]; count: number };
      try {
        result = await fetchPage(page);
      } catch (e: any) {
        // PGRST103: trang đang xem không còn (đơn vừa rời khỏi tab)
        if (page === 1 || e?.code !== 'PGRST103') throw e;
        result = { data: [], count: 0 };
      }
      if (page > 1 && result.data.length === 0) {
        shownPage = 1;
        result = await fetchPage(1);
      }
      if (key !== latestKey.current || seq < appliedList.current) return;
      appliedList.current = seq;
      shownKey.current = `${key}|${shownPage}`;
      listCache.current.delete(shownKey.current);
      listCache.current.set(shownKey.current, { orders: result.data, total: result.count });
      if (listCache.current.size > 40) listCache.current.delete(listCache.current.keys().next().value!);
      setOrders(result.data);
      setTotalOrders(result.count);
      setCurrentPage(shownPage);
    };

    // 2. Fetch Lightweight Statuses for Tab Counts — chạy SONG SONG với danh sách.
    // Hai tập: đơn trong tháng đang chọn (số đỏ) và đơn tháng liền trước còn
    // chưa xong (số xanh). Cùng đi qua buildTabCounts để chỉ có MỘT bộ công thức.
    // Số trên nút con đếm bằng đúng truy vấn của danh sách (cả bộ lọc đang chọn).
    // Đang tìm kiếm thì danh sách bỏ qua tab nên không đếm.
    const loadCounts = async () => {
      const subTabs = searchTerm ? [] : getSubTabs(currentTab);
      const [monthRows, prevMonthRows, subCounts] = await Promise.all([
        orderService.getAllOrderStatuses(orderMonth, orderYear),
        orderService.getPrevMonthPendingStatuses(orderMonth, orderYear),
        Promise.all(subTabs.map(async subTab => {
          const { count } = await orderService.getOrders(currentTab, 1, ITEMS_PER_PAGE, selectedSalesRep, {
            ...filters,
            subTab,
            countOnly: true,
          });
          return [subTab, count] as const;
        })),
      ]);
      if (key !== latestKey.current || seq < appliedCounts.current) return;
      appliedCounts.current = seq;
      setTabCounts(buildTabCounts(monthRows));
      setCarryOverCounts(buildTabCounts(prevMonthRows));
      setSubTabData({ tab: currentTab, counts: Object.fromEntries(subCounts) });
    };

    const logError = (error: unknown) => console.error("Failed to fetch data", error);
    await Promise.all([
      loadList().catch(logError).finally(() => {
        if (seq === fetchSeq.current) setLoading(false);
      }),
      loadCounts().catch(logError),
    ]);
  };

  // Thẻ đơn và realtime gọi lại sau một lúc chờ: luôn dùng bản refreshOrders mới
  // nhất, nếu không chúng tải theo bộ lọc cũ.
  const refreshRef = useRef(refreshOrders);
  refreshRef.current = refreshOrders;
  const reloadOrders = useCallback((page?: number) => refreshRef.current(page), []);

  // Chỉ tải lại khi ĐỔI NGƯỜI đăng nhập, không phải mỗi lần đối tượng session được
  // gán lại (lúc mở app xảy ra nhiều lần, làm danh sách tải lặp).
  useEffect(() => {
    if (session) {
      // Reset to page 1 on filter change
      setCurrentPage(1);
      refreshOrders(1);
    } else {
      listCache.current.clear();
      shownKey.current = '';
      setOrders([]);
      setOvertimeMap(new Map());
    }
  }, [currentTab, currentSubTab, session?.user?.id, selectedSalesRep, debouncedSearchTerm, fromDate, toDate, paymentVerifyStatus, startSort, orderMonth, orderYear, includeCarryOver]); // Trigger on any filter change

  // Ngoài giờ (Admin, NVKD): tải SAU khi danh sách đã hiện
  useEffect(() => {
    if (!canSeeOvertime(userRole)) return;
    const ids = orders.filter(o => !o.rework_of_order_id).map(o => o.id);
    if (!ids.length) return;
    const seq = ++overtimeSeq.current;
    orderService.getOvertimeInfo(ids).then(info => {
      if (!info || seq !== overtimeSeq.current) return;
      setOvertimeMap(prev => {
        const next = new Map(prev);
        ids.forEach(id => next.delete(id));
        info.forEach((value, id) => next.set(id, value));
        return next;
      });
    }).catch(error => console.error('getOvertimeInfo:', error));
  }, [orders, userRole]);


  const handleCreateOrder = () => {
    setEditingOrder(null);
    setReworkOf(null);
    setIsModalOpen(true);
  };

  const handleEditOrder = (order: Order) => {
    setEditingOrder(order);
    setReworkOf(null);
    setIsModalOpen(true);
  };

  // Tạo đơn sản xuất lại từ một đơn bị lỗi (xem setup_rework_orders.sql).
  // Treo vào đơn GỐC tận cùng: bấm trên đơn -L1 thì vẫn ra -L2 của gốc. Tải lại
  // gốc để biết đã có bao nhiêu đơn -L (mã dự kiến hiện trong form; mã thật do
  // trigger CSDL sinh khi lưu). Nội dung chép từ đơn đang xem.
  const handleRework = async (order: Order) => {
    try {
      const rootId = order.rework_of_order_id || order.id;
      const root = await orderService.getById(rootId);
      const nextCode = `${root.order_code}-L${(root.reworks?.length || 0) + 1}`;
      setEditingOrder(buildReworkDraft(order, root) as Order);
      setReworkOf({ id: root.id, order_code: root.order_code, nextCode });
      setIsModalOpen(true);
    } catch (e) {
      alert('Không tải được đơn gốc: ' + (e as Error).message);
    }
  };

  const handleSubmitOrder = async (orderData: Partial<Order>) => {
    // Bản nháp đơn sản xuất lại không có id -> luôn là tạo mới
    const isCreating = !editingOrder?.id || !!reworkOf;

    // Auto-assign Sales Rep ID for new orders if user is NhanVienKinhDoanh
    // (đơn sản xuất lại giữ NVKD của đơn gốc; chỉ gán khi gốc không có)
    if (isCreating && userRole === 'NhanVienKinhDoanh' && session?.user?.id && (!reworkOf || !orderData.sales_rep_id)) {
      orderData.sales_rep_id = session.user.id;
    }

    try {
      if (!isCreating) {
        await orderService.updateOrder(editingOrder!.id, orderData);
      } else {
        await orderService.createOrder(orderData);
      }
    } catch (e: any) {
      // 23505 = trùng UNIQUE(order_code): hai người tạo đơn làm lại cùng lúc
      const msg = e?.code === '23505'
        ? 'Mã đơn vừa bị trùng (có người tạo cùng lúc). Vui lòng bấm Lưu lại.'
        : (e?.message || 'Lỗi không rõ');
      alert('Không lưu được đơn hàng: ' + msg);
      return;
    }
    setIsModalOpen(false);
    setReworkOf(null);
    reloadOrders(); // Use shared refresh
  };

  const ActionButtons = [
    { label: "Nhập đơn mới", icon: "fa-plus", color: COLORS.btnNewOrder, onClick: handleCreateOrder, roles: ['Admin', 'NhanVienKinhDoanh', 'KeToan'] },
    { label: "Quản lý KH", icon: "fa-users", color: COLORS.btnCustomer, onClick: () => setIsCustomerManagerOpen(true), roles: ['Admin', 'NhanVienKinhDoanh', 'KeToan'] },
    { label: "BC Khách hàng", icon: "fa-chart-bar", color: "#5D4037", onClick: () => setIsCustomerReportOpen(true), roles: ['Admin', 'NhanVienKinhDoanh', 'KeToan'] },
    { label: "DT theo KH", icon: "fa-coins", color: "#00695C", onClick: () => setIsCustomerRevenueOpen(true), roles: ['Admin', 'KeToan', 'NhanVienKinhDoanh'] },
    { label: "Báo cáo ngày", icon: "fa-chart-line", color: "#1d4ed8", onClick: () => setIsDailyReportOpen(true), roles: ['Admin', 'KeToan'] },
    { label: "Thưởng NVKD", icon: "fa-percent", color: COLORS.btnBonusSales, onClick: () => setIsSalesCommOpen(true), roles: ['Admin', 'NhanVienKinhDoanh', 'KeToan'] },
    { label: "Thưởng HHSX", icon: "fa-gift", color: COLORS.btnBonusStaff, onClick: () => setIsStaffCommOpen(true), roles: ['Admin', 'KeToan', 'QuanLySanXuat', 'NhanVienSanXuat', 'NhanVienThietKe', 'NhanVienBinhFile', 'NhanVienGiaoHang'] }, // Allowed for production staff to see own bonus
    // { label: "Xuất Toàn bộ Thưởng", icon: "fa-file-excel", color: COLORS.btnExportBonus, onClick: () => alert("Tính năng Xuất thưởng đang phát triển"), roles: ['Admin', 'KeToan'] },
    { label: "BC Hoạt động", icon: "fa-chart-pie", color: COLORS.btnActivityReport, onClick: () => setIsActivityReportOpen(true), roles: ['Admin', 'QuanLySanXuat', 'NhanVienSanXuat', 'NhanVienThietKe', 'NhanVienBinhFile', 'KeToan'] },
    { label: "Lịch sử HĐ", icon: "fa-history", color: "#607d8b", onClick: () => setIsActivityLogOpen(true), roles: ['Admin', 'KeToan', 'QuanLySanXuat'] },
    { label: "BC SX lại", icon: "fa-rotate", color: "#e65100", onClick: () => setIsReworkReportOpen(true), roles: ['Admin', 'KeToan', 'QuanLySanXuat'] },
    { label: "BC Ngoài giờ", icon: "fa-moon", color: "#ea580c", onClick: () => setIsOvertimeReportOpen(true), roles: ['Admin', 'KeToan'] },
    { label: "Tra mã CK", icon: "fa-magnifying-glass-dollar", color: "#0f766e", onClick: () => setIsTransferLookupOpen(true), roles: ['Admin', 'KeToan', 'NhanVienKinhDoanh'] },
    { label: "Báo cáo TC", icon: "fa-cash-register", color: COLORS.btnFinanceReport, onClick: () => setIsFinancialReportOpen(true), roles: ['Admin', 'KeToan'] },
    { label: "Thống kê HS", icon: "fa-person-digging", color: COLORS.btnWorkStats, onClick: () => setIsPerformanceStatsOpen(true), roles: ['Admin', 'QuanLySanXuat', 'NhanVienSanXuat', 'NhanVienThietKe', 'NhanVienBinhFile'] }, // Allowed for production staff to see own stats
    { label: "Đánh giá NVKD", icon: "fa-chart-line", color: COLORS.btnEvalSales, onClick: () => setIsSalesEvalOpen(true), roles: ['Admin', 'NhanVienKinhDoanh', 'KeToan'] },
    { label: "Xem công nợ", icon: "fa-file-invoice-dollar", color: COLORS.btnDebt, onClick: () => setIsDebtReportOpen(true), roles: ['Admin', 'KeToan', 'NhanVienKinhDoanh'] }, // Sales needs to see debt
    { label: "Xem đơn Cần thu", icon: "fa-hand-holding-dollar", color: COLORS.btnCollect, onClick: () => setIsCollectionReportOpen(true), roles: ['Admin', 'KeToan', 'NhanVienKinhDoanh'] },
    { label: "Quản lý nhân viên", icon: "fa-user-tie", color: "#455a64", onClick: () => setIsEmployeeManagerOpen(true), roles: ['Admin'] },
    { label: "Thiết lập KPI", icon: "fa-bullseye", color: "#d84315", onClick: () => setIsKPIManagerOpen(true), roles: ['Admin'] },
    { label: "Cài đặt AI", icon: "fa-robot", color: "#f59e0b", onClick: () => setIsAISettingsOpen(true), roles: ['Admin'] },
  ];

  // Filter orders based on current Tab (for Board View)
  const filteredOrders = useMemo(() => {
    // 1. Always start with the full list, but we will apply filters sequentially.
    // Note: We do NOT return early for 'Tất cả' anymore because we need to respect Search/Date/Rep filters.

    return orders.filter(order => {
      // 0. Global Filters (Date, Search, SalesRep, PaymentStatus)

      // A. Search
      if (searchTerm) {
        const lowerTerm = searchTerm.toLowerCase();
        const matches = (
          (order.order_code || '').toLowerCase().includes(lowerTerm) ||
          (order.customer?.name || '').toLowerCase().includes(lowerTerm) ||
          (order.customer?.code || '').toLowerCase().includes(lowerTerm) ||
          (order.description || '').toLowerCase().includes(lowerTerm)
        );
        if (!matches) return false;

        // IF SEARCHING: SKIP ALL STATUS FILTERS -> RETURN TRUE for matches
        return true;
      }

      // B. Date Range
      if (fromDate) {
        if (new Date(order.created_at) < new Date(fromDate)) return false;
      }
      if (toDate) {
        // Add 1 day to include the end date fully
        const end = new Date(toDate);
        end.setHours(23, 59, 59);
        if (new Date(order.created_at) > end) return false;
      }

      // C. Sales Rep (Cleaned up: Handled by Server-side filtering now)
      // if (selectedSalesRep !== 'all') { ... }

      // D. Payment Verify Status
      if (paymentVerifyStatus !== 'all') {
        if (paymentVerifyStatus === 'verified' && !order.payment_confirmed) return false;
        if (paymentVerifyStatus === 'pending' && order.payment_confirmed) return false;
      }

      const normalizedTab = currentTab.normalize('NFC');

      // Đơn sản xuất lại: chỉ hiện ở tab riêng và "Tất cả" (khi đang làm).
      // Chúng chép cờ has_* từ đơn gốc nên phải chặn TRƯỚC khi tới các tab công đoạn.
      if (normalizedTab === REWORK_TAB.normalize('NFC')) {
        if (!order.rework_of_order_id) return false;
        const done = order.status === 'HoanThanh' || order.status === 'Huy';
        if (currentSubTab === 'Đã xong') return done;
        if (currentSubTab === 'Chưa xong') return !done;
        return true;
      }
      if (order.rework_of_order_id && normalizedTab !== 'Tất cả') return false;

      // Explicitly handle 'Tất cả' to show ONLY ACTIVE orders (Exclude HoanThanh, DaGiaoHang, Huy)
      if (normalizedTab === 'Tất cả') {
        return order.status !== 'HoanThanh' && order.status !== 'DaGiaoHang' && order.status !== 'Huy';
      }

      // 1. Group 1: Main Statuses
      const statusMap: Record<string, string> = {
        'Moi': 'Moi',
        'Tiếp nhận': 'TiepNhan',
        'TiepNhan': 'TiepNhan',
        // 'Nhận File': 'NhanFile', // REMOVED: Handled specially below
        'Xử lý File': 'XuLyFile',
        'Bình File': 'BinhFile',
        'In': 'In',
        'Thành Phẩm': 'ThanhPham',
        'Đóng gói': 'DongGoi',
        'Chờ giao hàng': 'ChoGiaoHang',
        'Đã giao hàng': 'DaGiaoHang',
        'Đã hoàn thành': 'HoanThanh',
        'Hoàn thành': 'HoanThanh',
        'Đã hủy': 'Huy',
        'Tạm ngưng': 'TamNgung'
      };

      // Special Case: "Nhận File" Tab includes Moi, TiepNhan, NhanFile
      if (normalizedTab === 'Nhận File') {
        return order.status === 'Moi' || order.status === 'TiepNhan' || order.status === 'NhanFile';
      }

      // Tab In có nút con duyệt mẫu — công thức ở utils/sampleApproval.ts
      if (normalizedTab === 'In') {
        if (order.status !== 'In') return false;
        if (currentSubTab === SAMPLE_WAITING_TAB) return isAwaitingApprovalAtPrint(order);
        if (currentSubTab === SAMPLE_APPROVED_TAB) return isSampleApprovedAtPrint(order);
        return true;
      }

      // Handle direct map match
      if (statusMap[normalizedTab]) {
        const targetStatus = statusMap[normalizedTab];
        if (targetStatus === 'HoanThanh') {
          return order.status === 'HoanThanh' || order.status === 'DaGiaoHang';
        }
        return order.status === targetStatus;
      }

      // ... existing special filters ...
      if (normalizedTab === 'Gấp') return order.is_urgent && order.status !== 'Huy' && order.status !== 'HoanThanh';
      if (normalizedTab === 'Xuất hóa đơn') {
        const initialCheck = order.vat_amount > 0 && order.status !== 'Huy';
        if (!initialCheck) return false;
        if (currentSubTab === 'Đã xuất') return order.invoice_status === 'Issued';
        if (currentSubTab === 'Chưa xuất') return order.invoice_status !== 'Issued';
        return true;
      }
      if (normalizedTab === 'Thiết Kế') {
        if (!order.has_design) return false;
        if (currentSubTab === 'Đã hoàn thành') return isTaskDone(order.design_status, order.status);
        if (currentSubTab === 'Chưa hoàn thành') return !isTaskDone(order.design_status, order.status);
        return true;
      }
      if (normalizedTab === 'In Khổ Lớn') {
        if (!order.has_large_print) return false;
        if (currentSubTab === 'Đã hoàn thành') return isTaskDone(order.large_print_status, order.status);
        if (currentSubTab === 'Chưa hoàn thành') return !isTaskDone(order.large_print_status, order.status);
        return true;
      }
      if (normalizedTab === 'Bế Demi') {
        if (!order.has_be_demi) return false;
        if (currentSubTab === 'Đã hoàn thành') return isTaskDone(order.be_demi_status, order.status);
        if (currentSubTab === 'Chưa hoàn thành') return !isTaskDone(order.be_demi_status, order.status);
        return true;
      }
      if (normalizedTab === 'Gia công ngoài') {
        if (!order.has_gia_cong_ngoai) return false;
        if (currentSubTab === 'Đã hoàn thành') return isTaskDone(order.outsource_status, order.status);
        if (currentSubTab === 'Chưa hoàn thành') return !isTaskDone(order.outsource_status, order.status);
        return true;
      }
      if (normalizedTab === 'Ép Kim') {
        if (!order.has_ep_kim) return false;
        if (currentSubTab === 'Đã hoàn thành') return isTaskDone(order.ep_kim_status, order.status);
        if (currentSubTab === 'Chưa hoàn thành') return !isTaskDone(order.ep_kim_status, order.status);
        return true;
      }

      return true;
    }).sort((a, b) => {
      // E. Sorting
      if (startSort === 'oldest') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (startSort === 'value_desc') return b.total_amount - a.total_amount;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime(); // Default newest
    });
  }, [orders, currentTab, currentSubTab, searchTerm, fromDate, toDate, selectedSalesRep, paymentVerifyStatus, startSort]);

  // Gắn thông tin ngoài giờ vào thẻ (useMemo để đối tượng đơn không đổi mỗi lần vẽ)
  const boardOrders = useMemo(
    () => filteredOrders.map(o => overtimeMap.has(o.id) ? { ...o, overtime: overtimeMap.get(o.id) } : o),
    [filteredOrders, overtimeMap]
  );

  if (trackingCode) {
    return <TrackingPage token={trackingCode} />;
  }

  if (!session) {
    return <Login />;
  }

  const handleViewHistory = (orderCode: string) => {
    setHistoryOrderCode(orderCode);
    setIsActivityLogOpen(true);
  };

  // Mở đơn gốc / đơn làm lại từ chip liên kết: tìm theo mã (tìm kiếm bỏ qua
  // lọc tab). Gõ mã gốc sẽ thấy cả gốc lẫn các đơn -L của nó — đúng ý "theo dõi".
  const handleOpenOrder = (ref: { id: string; order_code: string }) => {
    if (currentTab === '📊 Tổng quan') setCurrentTab('Tất cả');
    setSearchTerm(ref.order_code);
  };

  // Mở đơn từ kết quả tra mã CK. Bộ lọc tháng chặn đơn tháng khác và ô tìm kiếm không
  // bỏ qua nó, nên phải nhảy sang đúng tháng tạo đơn + bỏ lọc ngày, rồi mới tìm theo mã.
  const handleOpenOrderFromLookup = (order: { order_code: string; created_at: string }) => {
    const created = new Date(order.created_at);
    setOrderMonth(created.getMonth() + 1);
    setOrderYear(created.getFullYear());
    setFromDate('');
    setToDate('');
    if (currentTab === '📊 Tổng quan') setCurrentTab('Tất cả');
    setSearchTerm(order.order_code);
  };

  return (
    <div className="min-h-screen pb-10 bg-gray-100 font-sans text-[15px]">

      {/* Top Action Bar - Sticky */}
      <div className="sticky top-0 z-50 bg-white shadow-md border-b border-gray-200 px-4 py-2 flex flex-col md:flex-row items-start justify-between gap-4">
        {/* Left: User Profile Card */}
        <div
          onClick={() => setIsAccountSettingsOpen(true)}
          className="flex-shrink-0 w-full md:w-[280px] bg-white border border-gray-200 rounded-lg p-2 shadow-sm flex items-center justify-between gap-2 cursor-pointer hover:bg-gray-50 transition-colors group"
        >
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="w-10 h-10 rounded-full bg-teal-100 flex items-center justify-center text-teal-700">
              <i className="fa-solid fa-user-tie text-xl"></i>
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-gray-800 text-sm truncate" title={userProfile?.full_name || session.user.email}>
                {userProfile?.full_name || session.user.email?.split('@')[0]}
              </span>
              <span className="text-xs text-gray-500 truncate" title={session.user.email}>
                {session.user.email}
              </span>
              {userRole && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded w-fit mt-0.5 ${userRole === 'Admin' ? 'bg-purple-100 text-purple-700' :
                  (userRole === 'NhanVienKinhDoanh' || userRole === 'Nhân Viên Kinh Doanh') ? 'bg-blue-100 text-blue-700' :
                    'bg-gray-100 text-gray-700'
                  }`}>
                  {userRole === 'NhanVienKinhDoanh' ? 'Nhân Viên Kinh Doanh' :
                    userRole === 'QuanLySanXuat' ? 'Quản Lý Sản Xuất' :
                      userRole === 'NhanVienSanXuat' ? 'Nhân Viên Sản Xuất' :
                        userRole === 'NhanVienThietKe' ? 'Nhân Viên Thiết Kế' :
                          userRole === 'KeToan' ? 'Kế Toán' :
                            userRole === 'NhanVienGiaoHang' ? 'Nhân Viên Giao Hàng' :
                              userRole}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1 border-l pl-2 border-gray-100">
            {loading && <i className="fa-solid fa-circle-notch fa-spin text-teal-500 text-xs" title="Đang cập nhật..."></i>}
            <div onClick={(e) => e.stopPropagation()}>
              <NotificationBell userId={session.user.id} onOpenOrder={(orderCode) => {
                setSearchTerm(orderCode);
              }} />
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); authService.signOut(); }}
              className="w-8 h-8 rounded hover:bg-red-50 text-gray-400 hover:text-red-500 transition-colors flex items-center justify-center"
              title="Đăng xuất"
            >
              <i className="fa-solid fa-right-from-bracket"></i>
            </button>
          </div>
        </div>

        {/* Right: Button Action Grid */}
        <div className="flex-1">
          {/* Mobile Menu Toggle */}
          <button
            onClick={() => setIsActionMenuOpen(!isActionMenuOpen)}
            className="md:hidden w-full bg-[#00796b] text-white py-2 rounded mb-2 font-bold flex items-center justify-center gap-2 shadow-sm"
          >
            <i className={`fa-solid ${isActionMenuOpen ? 'fa-chevron-up' : 'fa-bars'}`}></i>
            {isActionMenuOpen ? 'Thu gọn Menu' : 'Menu Thao Tác'}
          </button>

          {/* Action Grid */}
          <div className={`${isActionMenuOpen ? 'grid' : 'hidden'} md:grid grid-cols-2 md:grid-cols-7 gap-2 transition-all duration-300`}>
            {ActionButtons
              .filter(btn => !btn.roles || btn.roles.includes(userRole))
              .map((btn, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    btn.onClick();
                    setIsActionMenuOpen(false); // Auto-close on mobile click
                  }}
                  className="flex items-center justify-center gap-1 px-1.5 py-1.5 rounded text-white text-[11px] font-bold hover:opacity-90 transition shadow-sm whitespace-nowrap overflow-hidden text-ellipsis min-h-[32px]"
                  style={{ backgroundColor: btn.color }}
                  title={btn.label}
                >
                  <i className={`fa-solid ${btn.icon} text-[10px]`}></i> <span>{btn.label}</span>
                </button>
              ))}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-[1900px] mx-auto px-4 mt-4">

        {/* AI Alerts Widget */}
        <DashboardAlerts userRole={userRole} />

        {/* 1. Status Tabs */}
        <StatusTabs
          currentTab={currentTab}
          onTabChange={setCurrentTab}
          currentSubTab={currentSubTab}
          onSubTabChange={setCurrentSubTab}
          counts={tabCounts}
          subTabCounts={!searchTerm && subTabData.tab === currentTab ? subTabData.counts : {}}
          carryOverCounts={carryOverCounts}
          prevMonthLabel={prevMonthLabel(orderMonth, orderYear)}
          onCarryOverClick={(tabKey) => {
            setCurrentTab(tabKey);
            setIncludeCarryOver(true);
          }}
          userRole={userRole}
        />

        {/* Filters & View Toggle */}
        <div className="flex flex-wrap items-end gap-2 bg-white p-3 rounded-lg shadow-sm border border-gray-200 mt-4 mb-4">

          {/* 1. Search */}
          <div className="flex-1 min-w-[200px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">Tìm kiếm</label>
            <div className="relative">
              <i className="fa-solid fa-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs"></i>
              <input
                type="text"
                name="search_orders"
                autoComplete="off"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Mã đơn, Tên KH..."
                className="w-full pl-8 pr-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-1 focus:ring-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* 2. From Date */}
          <div className="w-[130px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">Từ ngày</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm" />
          </div>

          {/* 3. To Date */}
          <div className="w-[130px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">Đến ngày</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm" />
          </div>

          {/* 4. Sales Rep */}
          <div className="w-[180px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">Nhân viên KD</label>
            <div className="flex gap-1">
              <select
                value={selectedSalesRep}
                onChange={(e) => setSelectedSalesRep(e.target.value)}
                className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm"
              >
                <option value="all">Tất cả NVKD</option>
                {session?.user?.id && <option value={session.user.id}>Đơn hàng của tôi</option>}
                {salesRepsList.map(rep => (
                  <option key={rep.id} value={rep.id}>{rep.full_name || rep.email}</option>
                ))}
              </select>

            </div>
          </div>

          {/* 5. MONTH/YEAR SELECTOR — Prominent */}
          <div className="flex-1 min-w-[220px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">
              <i className="fa-solid fa-calendar-days mr-1"></i>Đơn Hàng Tháng
            </label>
            <div className="flex items-center gap-1.5 bg-gradient-to-r from-teal-600 to-teal-700 text-white px-3 py-1 rounded-lg shadow">
              <select
                value={orderMonth}
                onChange={(e) => setOrderMonth(Number(e.target.value))}
                className="bg-white/20 text-white font-bold text-base rounded px-2 py-1 cursor-pointer border border-white/30 focus:outline-none appearance-none text-center flex-1"
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1} className="text-gray-800 bg-white">Tháng {i + 1}</option>
                ))}
              </select>
              <span className="text-white/60 font-bold">/</span>
              <select
                value={orderYear}
                onChange={(e) => setOrderYear(Number(e.target.value))}
                className="bg-white/20 text-white font-bold text-base rounded px-2 py-1 cursor-pointer border border-white/30 focus:outline-none appearance-none text-center"
                style={{ minWidth: '70px' }}
              >
                {Array.from({ length: 5 }, (_, i) => {
                  const y = new Date().getFullYear() - 2 + i;
                  return <option key={y} value={y} className="text-gray-800 bg-white">{y}</option>;
                })}
              </select>
            </div>

            {/* Đơn tháng trước chưa xong: cho xem kèm vào danh sách tháng này */}
            {(carryOverCounts.all || 0) > 0 && (
              <label className="flex items-center gap-1.5 mt-1 cursor-pointer text-[11px] font-bold text-[#2563eb] hover:underline">
                <input
                  type="checkbox"
                  checked={includeCarryOver}
                  onChange={(e) => setIncludeCarryOver(e.target.checked)}
                  className="accent-[#2563eb] cursor-pointer"
                />
                Gồm đơn tồn {prevMonthLabel(orderMonth, orderYear)} ({carryOverCounts.all})
              </label>
            )}
          </div>

          {/* 5. Sort */}
          <div className="w-[140px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">Sắp xếp</label>
            <select
              value={startSort}
              onChange={(e) => setSortOrder(e.target.value)}
              className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm"
            >
              <option value="newest">Ngày tạo: Mới nhất</option>
              <option value="oldest">Ngày tạo: Cũ nhất</option>
              <option value="value_desc">Giá trị: Cao - Thấp</option>
            </select>
          </div>

          {/* 6. Payment Status */}
          <div className="w-[140px]">
            <label className="text-[11px] font-bold text-gray-500 block mb-1">Trạng thái xác nhận</label>
            <select
              value={paymentVerifyStatus}
              onChange={(e) => setPaymentVerifyStatus(e.target.value)}
              className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm"
            >
              <option value="all">Tất cả</option>
              <option value="verified">Đã xác nhận</option>
              <option value="pending">Chờ xác nhận</option>
            </select>
          </div>

          {/* 7. View Toggles */}
          <div className="flex items-center gap-1 ml-auto">
            <button
              onClick={() => setViewMode('board')}
              className={`w-9 h-9 rounded flex items-center justify-center transition-all ${viewMode === 'board' ? 'bg-[#00796b] text-white shadow-sm' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}
              title="Board View"
            >
              <i className="fa-solid fa-grip"></i>
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`w-9 h-9 rounded flex items-center justify-center transition-all ${viewMode === 'list' ? 'bg-[#00796b] text-white shadow-sm' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}
              title="List View"
            >
              <i className="fa-solid fa-list"></i>
            </button>
            <button
              onClick={() => refreshOrders(currentPage)}
              className="w-9 h-9 rounded flex items-center justify-center bg-gray-500 text-white hover:bg-gray-600 shadow-sm transition-all"
              title="Làm mới"
            >
              <i className="fa-solid fa-rotate"></i>
            </button>
            <button
              onClick={() => {
                setSearchTerm('');
                setFromDate('');
                setToDate('');
                setSelectedSalesRep('all');
                setSortOrder('newest');
                setPaymentVerifyStatus('all');
                // Reset month to current
                const resetNow = new Date();
                setOrderMonth(resetNow.getMonth() + 1);
                setOrderYear(resetNow.getFullYear());
                setIncludeCarryOver(false);
              }}
              className="w-9 h-9 rounded flex items-center justify-center bg-gray-400 text-white hover:bg-gray-500 shadow-sm transition-all"
              title="Xóa bộ lọc"
            >
              <i className="fa-solid fa-filter-circle-xmark"></i>
            </button>
          </div>
        </div>


        {/* Content Area */}
        {loading && orders.length === 0 && currentTab !== "📊 Tổng quan" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 animate-pulse">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="bg-white h-48 rounded-lg border border-gray-200 shadow-sm"></div>
            ))}
          </div>
        ) : (
          <>
            {currentTab === "📊 Tổng quan" ? (
              <Dashboard
                currentUser={{ ...session?.user, role: userRole }}
                onEditOrder={handleEditOrder}
                onReworkOrder={handleRework}
              />
            ) : (
              // Order List View (For all other tabs)
              <>
                {viewMode === 'board' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 pb-10">
                    {boardOrders.map(order => (
                      <OrderCard
                        key={order.id}
                        order={order}
                        onEdit={handleEditOrder}
                        onRefresh={reloadOrders}
                        currentUser={{ ...session?.user, role: userRole }}
                        onViewHistory={handleViewHistory}
                        onRework={handleRework}
                        onOpenOrder={handleOpenOrder}
                      />
                    ))}
                    {filteredOrders.length === 0 && <p className="col-span-full text-center text-gray-500 py-10 bg-white rounded-lg border border-gray-200 shadow-sm">Không có đơn hàng nào trong mục này.</p>}
                  </div>
                ) : (
                  <OrderList
                    orders={filteredOrders}
                    onEdit={handleEditOrder}
                    onRefresh={reloadOrders}
                    currentUser={{ ...session?.user, role: userRole }}
                    tabCounts={tabCounts}
                    currentTab={currentTab}
                    onViewHistory={handleViewHistory}
                    onRework={handleRework}
                    onOpenOrder={handleOpenOrder}
                  />
                )}
              </>
            )}
          </>
        )}

        {/* Pagination Controls */}
        <div className="flex justify-between items-center mt-4 bg-white p-3 rounded shadow-sm border border-gray-200">
          <div className="text-sm text-gray-600">
            Trang <strong>{currentPage}</strong> / {Math.max(1, Math.ceil(totalOrders / ITEMS_PER_PAGE))} (Tổng: {totalOrders})
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => {
                const newPage = currentPage - 1;
                setCurrentPage(newPage);
                refreshOrders(newPage);
              }}
              disabled={currentPage === 1 || loading}
              className="px-3 py-1 bg-white border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50 text-sm font-medium"
            >
              <i className="fa-solid fa-chevron-left mr-1"></i> Trước
            </button>
            <button
              onClick={() => {
                const newPage = currentPage + 1;
                setCurrentPage(newPage);
                refreshOrders(newPage);
              }}
              disabled={currentPage >= Math.ceil(totalOrders / ITEMS_PER_PAGE) || loading}
              className="px-3 py-1 bg-white border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50 text-sm font-medium"
            >
              Sau <i className="fa-solid fa-chevron-right ml-1"></i>
            </button>
          </div>
        </div>

      </main>

      {/* Modals */}
      <OrderModal
        isOpen={isModalOpen}
        onClose={() => { setIsModalOpen(false); setReworkOf(null); }}
        onSubmit={handleSubmitOrder}
        initialData={editingOrder}
        userRole={userRole as any}
        currentUserId={session?.user?.id}
        reworkOf={reworkOf}
      />

      {
        isCustomerManagerOpen && (
          <CustomerManager
            isOpen={isCustomerManagerOpen}
            onClose={() => setIsCustomerManagerOpen(false)}
          />
        )
      }

      {
        isEmployeeManagerOpen && (
          <EmployeeManager
            isOpen={isEmployeeManagerOpen}
            onClose={() => setIsEmployeeManagerOpen(false)}
          />
        )
      }

      {
        isKPIManagerOpen && (
          <KPIManager
            isOpen={isKPIManagerOpen}
            onClose={() => setIsKPIManagerOpen(false)}
          />
        )
      }

      {
        isFinancialReportOpen && (
          <FinancialReport onClose={() => setIsFinancialReportOpen(false)} />
        )
      }

      {/* Commission Modals */}
      <SalesCommissionModal
        isOpen={isSalesCommOpen}
        onClose={() => setIsSalesCommOpen(false)}
        currentUserRole={userRole}
        currentUserName={userProfile?.full_name}
      />

      <StaffCommissionModal
        isOpen={isStaffCommOpen}
        onClose={() => setIsStaffCommOpen(false)}
        currentUserRole={userRole}
        currentUserName={userProfile?.full_name}
      />

      <ActivityReportModal
        isOpen={isActivityReportOpen}
        onClose={() => setIsActivityReportOpen(false)}
        currentUserRole={userRole}
        currentUserName={userProfile?.full_name}
      />

      <ActivityLogModal
        isOpen={isActivityLogOpen}
        onClose={() => { setIsActivityLogOpen(false); setHistoryOrderCode(undefined); }}
        initialOrderCode={historyOrderCode}
      />

      <PerformanceStatsModal
        isOpen={isPerformanceStatsOpen}
        onClose={() => setIsPerformanceStatsOpen(false)}
        currentUserRole={userRole}
        currentUserName={userProfile?.full_name}
      />
      <SalesEvaluationModal
        isOpen={isSalesEvalOpen}
        onClose={() => setIsSalesEvalOpen(false)}
        currentUserRole={userRole || ''}
        currentUserName={userProfile?.full_name}
      />
      <DebtReportModal
        isOpen={isDebtReportOpen}
        onClose={() => setIsDebtReportOpen(false)}
      />
      <DailyReportModal
        isOpen={isDailyReportOpen}
        onClose={() => setIsDailyReportOpen(false)}
      />
      <CollectionReportModal
        isOpen={isCollectionReportOpen}
        onClose={() => setIsCollectionReportOpen(false)}
      />

      <CustomerReportModal
        isOpen={isCustomerReportOpen}
        onClose={() => setIsCustomerReportOpen(false)}
      />

      <CustomerRevenueModal
        isOpen={isCustomerRevenueOpen}
        onClose={() => setIsCustomerRevenueOpen(false)}
      />

      <ReworkReportModal
        isOpen={isReworkReportOpen}
        onClose={() => setIsReworkReportOpen(false)}
        onOpenOrder={(ref) => { setIsReworkReportOpen(false); handleOpenOrder(ref); }}
      />

      <OvertimeReportModal
        isOpen={isOvertimeReportOpen}
        onClose={() => setIsOvertimeReportOpen(false)}
        canApprove={canApproveOvertime(userRole)}
        onOpenOrder={(ref) => { setIsOvertimeReportOpen(false); handleOpenOrder(ref); }}
      />

      <TransferCodeLookupModal
        isOpen={isTransferLookupOpen}
        onClose={() => setIsTransferLookupOpen(false)}
        onOpenOrder={(order) => { setIsTransferLookupOpen(false); handleOpenOrderFromLookup(order); }}
      />

      <AISettingsModal
        isOpen={isAISettingsOpen}
        onClose={() => setIsAISettingsOpen(false)}
      />

      <AccountSettingsModal
        isOpen={isAccountSettingsOpen}
        onClose={() => setIsAccountSettingsOpen(false)}
        userProfile={userProfile}
        onProfileUpdate={() => {
          if (session?.user?.id) {
            authService.getUserProfile(session.user.id).then(p => {
              // Nạp lỗi thì GIỮ hồ sơ cũ. Ghi đè bằng null sẽ làm mất tên
              // người dùng, khiến báo cáo thưởng không biết lọc theo ai.
              if (p) setUserProfile(p);
              else console.error('Không nạp lại được hồ sơ, giữ nguyên dữ liệu cũ.');
            });
          }
        }}
      />

      <AIChatBot
        onOpenOrderModal={(data) => {
          setEditingOrder(data as any);
          setIsModalOpen(true);
        }}
        currentUserRole={userRole || ''}
      />
    </div >
  );
};

export default App;
