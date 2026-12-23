import type { ReceiptItem } from "@/lib/receipt-parse";

export type CategoryKind = "expense" | "fixed_cost" | "income" | "saving";

export type Category = {
  id: string;
  kind: CategoryKind;
  name: string;
  color: string;
  icon: string;
  sortOrder: number;
  hidden: boolean;
  archived: boolean;
  monthlyBudget?: number;
  favorite?: boolean;
};

export type ExpenseTarget = "shared" | "self_only" | "partner_only";
export type PaidByType = "member" | "shared_wallet";
export type PaymentMethodType = "personal" | "shared_wallet" | "shared_credit_card" | "household_account";
export type BurdenRule = "fifty_fifty" | "custom" | "income_ratio";
export type CompareTarget = "last_month" | "two_months_ago" | "three_month_average" | "six_months_ago" | "same_month_last_year";
export type SharedWalletTransactionType = "deposit" | "withdrawal" | "adjustment";
export type ReceiptRetentionPolicy = "none" | "30_days" | "90_days" | "1_year" | "forever";

export type HomeWidgetSettings = {
  monthEnd: boolean;
  payerBreakdown: boolean;
  categoryBudget: boolean;
  sharedWallet: boolean;
  incomeSchedule: boolean;
  burdenRatio: boolean;
};

export type HouseholdMember = {
  id: string;
  userId?: string;
  name: string;
  role: "owner" | "member";
  shareRatio: number;
};

export type HouseholdSettings = {
  groupName: string;
  inviteCode?: string;
  iconUrl?: string;
  saveReceiptImages?: boolean;
  receiptRetentionPolicy: ReceiptRetentionPolicy;
  improvementNotes: string;
  burdenRule: BurdenRule;
  customShares: Record<string, number>;
  homeWidgets: HomeWidgetSettings;
};

export type ActivePeriod = {
  /** 適用開始日。未設定（適用期間の移行前データ）は「いつでも有効」として扱う。 */
  startsOn?: string;
  /** 適用終了日。未設定なら終了なし。 */
  endsOn?: string;
};

export type Income = ActivePeriod & {
  id: string;
  name: string;
  amount: number;
  paidOn: string;
  earner: string;
  categoryId: string;
  recurring: boolean;
};

export type Saving = ActivePeriod & {
  id: string;
  name: string;
  amount: number;
  paidOn: number;
  categoryId: string;
  recurring: boolean;
};

export type FixedCost = ActivePeriod & {
  id: string;
  name: string;
  amount: number;
  paidOn: number;
  payer: string;
  categoryId: string;
  recurring: boolean;
  reviewTarget: boolean;
  reviewMemo?: string;
  /** 共通クレカ払いの固定費のみ設定する。未設定は現金/口座直接払い。 */
  paymentMethodType?: "shared_credit_card";
  paymentMethodId?: string;
};

export type Loan = ActivePeriod & {
  id: string;
  name: string;
  monthlyPayment: number;
  paidOn: number;
  remainingBalance: number;
  interestRate: number;
  payoffDate: string;
  hasBonusPayment: boolean;
  memo: string;
};

export type Expense = {
  id: string;
  amount: number;
  date: string;
  categoryId: string;
  payer: string;
  paidByType?: PaidByType;
  paidByUserId?: string;
  paymentMethodType?: PaymentMethodType;
  paymentMethodId?: string;
  target: ExpenseTarget;
  location?: string;
  memo: string;
  receiptImageUrl?: string;
  /** 長いレシートを複数枚に分けて撮影した場合の2枚目以降。1枚目はreceiptImageUrl。 */
  receiptExtraImageUrls?: string[];
  receiptOcrText?: string;
  receiptConfidence?: number;
  receiptExpiresAt?: string;
  receiptCompressedSize?: number;
  /** レシートから読み取った品目（値引きはマイナス）。ZaikoCanvas との連携を見据えて、保存したままの形で持つ。 */
  receiptItems?: ReceiptItem[];
};

export type CommonPaymentMethod = {
  id: string;
  type: PaymentMethodType;
  name: string;
  closingDay?: number;
  withdrawalDay?: number;
  withdrawalAccount?: string;
  archived: boolean;
};

export type SharedWalletTransaction = {
  id: string;
  type: SharedWalletTransactionType;
  amount: number;
  occurredOn: string;
  memo: string;
  memberId?: string;
};

export type SavingGoal = {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  dueDate?: string;
  memo?: string;
  archived: boolean;
};

export type MonthlySummary = {
  id: string;
  month: string;
  incomeTotal: number;
  fixedCostTotal: number;
  loanTotal: number;
  variableExpenseTotal: number;
  savingTotal: number;
  remainingBudget: number;
  landingResult: number;
  categoryExpenses: Record<string, number>;
  memo: string;
  closedAt: string;
};

export type NotificationRule = {
  id: string;
  type: "category_80" | "category_over" | "monthly_pace_over" | "fixed_cost_review";
  enabled: boolean;
  threshold?: number;
};

export type BudgetData = {
  householdGroupId?: string;
  currentUserId?: string;
  currentMemberId?: string;
  members: HouseholdMember[];
  settings: HouseholdSettings;
  categories: Category[];
  incomes: Income[];
  savings: Saving[];
  fixedCosts: FixedCost[];
  loans: Loan[];
  expenses: Expense[];
  commonPaymentMethods: CommonPaymentMethod[];
  sharedWalletTransactions: SharedWalletTransaction[];
  savingGoals: SavingGoal[];
  monthlySummaries: MonthlySummary[];
  notificationRules: NotificationRule[];
};
