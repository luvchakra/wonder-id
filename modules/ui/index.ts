/**
 * Shared design-system primitives owned by Experience Agent
 * (docs/plan/08-EXPERIENCE-AGENT-BACKLOG.md). Domain modules consume these
 * rather than hand-rolling their own per screen — see CLAUDE.md §13.
 */
export { Badge, SeverityBadge, StatusBadge, type BadgeTone } from "./Badge";
export { Card, CardHeader, CardBody, StatCard } from "./Card";
export { Button, LinkButton } from "./Button";
export { PendingSubmitButton } from "./PendingSubmitButton";
export { TableContainer, Thead, Th, Td, Tr, type HideBelow } from "./Table";
export { EmptyState, ErrorState, NotYetAvailable, CardGridSkeleton, TableSkeleton, DetailSkeleton } from "./States";
export { ThemeToggle, ThemeFlashGuard } from "./theme";
export { Avatar } from "./Avatar";
export { WorkspaceSwitcher } from "./WorkspaceSwitcher";
export { RiskTrendChart } from "./RiskTrendChart";
export { ConfirmActionDialog, type ConfirmActionResult, type BulkActionItemResult } from "./ConfirmAction";
export { EvidenceDrawer, useEvidenceDrawerParam } from "./Drawer";
export { ShellGlobalSearch, ShellNotifications } from "./ShellSearchAndNotifications";
export { DataTable, useTableState, useClientFilteredRows, SimpleDataTable, type DataTableColumn, type TableState, type SortDir } from "./DataTable";
export { AgentTabs, type AgentTabKey } from "./AgentTabs";
export { Field, TextField, TextareaField, SelectField, fieldInputClass, fieldLabelClass } from "./Field";
export { AiSummaryPanel } from "./AiSummaryPanel";
export { AccessGraphView, layoutNodes, toFlowEdges } from "./AccessGraphView";
export { AnnouncementsBanner } from "./AnnouncementsBanner";
export { AuthShell } from "./AuthShell";
export { FreeUntilNotice, isFreePeriod, freePeriodText, FREE_UNTIL_LABEL } from "./FreeUntilNotice";
export { WonderIDLogo, TenantLogo, type WonderIDLogoVariant, type WonderIDLogoSize } from "./Logo";
export { wonderIdBrand, brandTitle, type BrandAsset } from "./brand";
export { BrandProvider, useBrand, BrandName, BrandText } from "./BrandContext";
export { defaultBrand, withBrandName, titleFor, type Brand } from "./brandResolve";
export { OAuthProviderButton, SocialAuthButtons, useAuthProviderStatus, NOT_AVAILABLE_HINT } from "./SocialAuthButtons";
export type { AuthProviderStatus } from "./authProviderStatus";
export { BrowserFrame, PhoneFrame } from "./ProductShot";
export { FlowDiagram } from "./FlowDiagram";
export { AppSidebar, MobileNavDrawer, MobileNavTrigger, openMobileNav, type SidebarUser } from "./AppSidebar";
export { MobileTabBar } from "./MobileTabBar";
export { SHELL_NAV, ADMIN_AREA, navFor, isAdminPath, activeArea, searchNav, isNavItemActive, activeChildHref, type NavMatch, type ShellNavItem, type ShellNavLink, type ShellBadgeCounts } from "./shell-nav";
export { NavIcon } from "./NavIcon";
export { AccountPanel, type TenantOption } from "./AccountPanel";
export { KpiCard, type KpiTone } from "./KpiCard";
export { Tabs, TabPanel } from "./Tabs";
export { CountPills, type CountPill } from "./CountPills";
export { RequestNumberBarcode } from "./RequestNumberBarcode";
export { DonutChart, TrendChart } from "./charts.lazy";
export type { Slice, TrendSeries } from "./charts";
export { CoverageBars } from "./CoverageBars";
export { PeriodSelect, type PeriodOption } from "./PeriodSelect";
export { ACCESS_VIEW, ACCESS_VIEWS_COMPARED } from "./accessViews";
export { ObjectActionsMenu, CreateDialogForm, useCloseCreateDialog, type ObjectExportItem, type ObjectImportItem, type ObjectCreateItem } from "./ObjectActionsMenu";
export { RecordProvenance, provenanceText, type RecordProvenanceProps, type RecordProvenanceData } from "./RecordProvenance";
export { EnvironmentBadge, ENVIRONMENT_COLOR, environmentColor, type EnvironmentKind } from "./environment";
