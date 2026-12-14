"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Landmark,
  Loader2,
  Mail,
  QrCode,
  Shield,
  Trash2,
  User,
} from "lucide-react";
import {
  changePassword,
  deleteMyBankAccount,
  getAuthMe,
  getVietQrBanks,
  getVietQrImageProxyUrl,
  saveMyBankAccount,
  updateProfile,
  type EnterpriseUser,
  type VietQrBankOption,
} from "@/lib/auth";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert, Badge } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

const ROLE_LABELS: Record<string, string> = {
  user: "Thành viên (User)",
  accountant: "Kế toán (Accountant)",
  admin: "Quản trị viên (Admin)",
  super_admin: "Quản trị tối cao (Super Admin)",
};

const TEMPLATE_OPTIONS: Array<{ value: "compact2" | "compact" | "qr_only" | "print"; label: string }> = [
  { value: "compact2", label: "Compact 2 (Đầy đủ thông tin chuyển khoản)" },
  { value: "compact", label: "Compact (Gọn nhẹ kèm logo VietQR)" },
  { value: "qr_only", label: "QR Only (Chỉ hiển thị mã QR)" },
  { value: "print", label: "Print (Mẫu in quầy thu ngân)" },
];

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function ProfilePage() {
  const router = useRouter();
  const { notify } = useToast();

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<EnterpriseUser | null>(null);

  // Profile fields
  const [fullName, setFullName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileErr, setProfileErr] = useState("");

  // Bank Account (VietQR) fields
  const [banks, setBanks] = useState<VietQrBankOption[]>([]);
  const [bankSearch, setBankSearch] = useState("");
  const [selectedBankBin, setSelectedBankBin] = useState("970422");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [qrTemplate, setQrTemplate] = useState<"compact2" | "compact" | "qr_only" | "print">("compact2");
  const [savingBank, setSavingBank] = useState(false);
  const [removingBank, setRemovingBank] = useState(false);
  const [bankErr, setBankErr] = useState("");
  const [qrPreviewEpoch, setQrPreviewEpoch] = useState(0);

  // Password fields
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordErr, setPasswordErr] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([getAuthMe(), getVietQrBanks().catch(() => ({ banks: [], count: 0, partner_api_configured: false }))])
      .then(([res, bankRes]) => {
        if (!alive) return;
        if (!res.authenticated || !res.user) {
          router.replace("/login");
          return;
        }
        setUser(res.user);
        setFullName(res.user.full_name || "");
        setBanks(bankRes.banks);
        if (res.user.bank_account) {
          setSelectedBankBin(res.user.bank_account.bank_bin);
          setAccountNumber(res.user.bank_account.account_number);
          setAccountName(res.user.bank_account.account_name);
          setQrTemplate(res.user.bank_account.template || "compact2");
        } else {
          setAccountName(res.user.full_name || "");
          if (bankRes.banks.length > 0 && !bankRes.banks.some((b) => b.bin === "970422")) {
            setSelectedBankBin(bankRes.banks[0].bin);
          }
        }
        setLoading(false);
      })
      .catch(() => {
        if (alive) router.replace("/login");
      });
    return () => {
      alive = false;
    };
  }, [router]);

  const filteredBanks = useMemo(() => {
    const q = bankSearch.trim().toLowerCase();
    if (!q) return banks;
    return banks.filter(
      (b) =>
        b.shortName.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.name.toLowerCase().includes(q) ||
        b.bin.includes(q),
    );
  }, [banks, bankSearch]);

  const selectedBank = useMemo(
    () => banks.find((b) => b.bin === selectedBankBin) ?? filteredBanks[0] ?? null,
    [banks, filteredBanks, selectedBankBin],
  );

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!user || savingProfile) return;
    setProfileErr("");
    if (fullName.trim().length < 2) {
      setProfileErr("Họ và tên phải có ít nhất 2 ký tự.");
      return;
    }
    setSavingProfile(true);
    try {
      const res = await updateProfile({ full_name: fullName.trim() });
      setUser(res.user);
      notify("success", "Đã cập nhật hồ sơ cá nhân", "Thông tin hiển thị của bạn đã được lưu vào hệ thống.");
    } catch (err) {
      setProfileErr((err as Error).message);
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveBank(e: FormEvent) {
    e.preventDefault();
    if (!user || savingBank) return;
    setBankErr("");
    if (!selectedBank) {
      setBankErr("Vui lòng chọn ngân hàng nhận tiền.");
      return;
    }
    const cleanAcc = accountNumber.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9]{6,25}$/.test(cleanAcc)) {
      setBankErr("Số tài khoản ngân hàng phải gồm 6–25 ký tự chữ hoặc số, không có ký tự đặc biệt.");
      return;
    }
    if (accountName.trim().length < 2) {
      setBankErr("Vui lòng nhập tên chủ tài khoản ngân hàng.");
      return;
    }

    setSavingBank(true);
    try {
      const res = await saveMyBankAccount({
        bank_code: selectedBank.code,
        bank_bin: selectedBank.bin,
        bank_short_name: selectedBank.shortName,
        bank_name: selectedBank.name,
        bank_logo: selectedBank.logo,
        account_number: cleanAcc,
        account_name: accountName.trim(),
        template: qrTemplate,
      });
      setUser(res.user);
      setAccountNumber(res.bank_account.account_number);
      setAccountName(res.bank_account.account_name);
      setQrPreviewEpoch((v) => v + 1);
      notify(
        "success",
        "Đã lưu tài khoản ngân hàng VietQR",
        `${res.bank_account.bank_short_name} · ${res.bank_account.account_number} đã sẵn sàng tạo mã VietQR thật.`,
      );
    } catch (err) {
      setBankErr((err as Error).message);
    } finally {
      setSavingBank(false);
    }
  }

  async function handleRemoveBank() {
    if (!user?.bank_account || removingBank) return;
    setRemovingBank(true);
    setBankErr("");
    try {
      await deleteMyBankAccount();
      const refreshed = await getAuthMe();
      if (refreshed.user) setUser(refreshed.user);
      setAccountNumber("");
      notify("info", "Đã gỡ tài khoản ngân hàng VietQR", "Bạn cần khai báo lại trước khi tạo mã QR thanh toán mới.");
    } catch (err) {
      setBankErr((err as Error).message);
    } finally {
      setRemovingBank(false);
    }
  }

  async function handleSavePassword(e: FormEvent) {
    e.preventDefault();
    if (!user || savingPassword) return;
    setPasswordErr("");
    if (user.has_password && !currentPassword) {
      setPasswordErr("Vui lòng nhập mật khẩu hiện tại.");
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-zÀ-ỹ]/.test(newPassword) || !/\d/.test(newPassword)) {
      setPasswordErr("Mật khẩu mới phải có ít nhất 8 ký tự, gồm cả chữ cái và chữ số.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordErr("Xác nhận mật khẩu mới chưa khớp.");
      return;
    }
    setSavingPassword(true);
    try {
      const res = await changePassword({
        current_password: user.has_password ? currentPassword : null,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      const refreshed = await getAuthMe();
      if (refreshed.user) setUser(refreshed.user);
      notify("success", res.message, "Các phiên đăng nhập trên thiết bị khác đã được thu hồi để bảo mật.");
    } catch (err) {
      setPasswordErr((err as Error).message);
    } finally {
      setSavingPassword(false);
    }
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
        <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
      </div>
    );
  }

  const savedBank = user.bank_account ?? null;

  return (
    <AppShell
      user={user}
      pageTitle="Hồ sơ cá nhân"
      breadcrumbs={[{ label: "CashFlow Guard AI", href: "/dashboard" }, { label: "Hồ sơ cá nhân" }]}
      headerActions={
        <Link
          href="/security"
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECF0] bg-white px-3 text-[13px] font-semibold text-[#344054] transition hover:border-[#F8C9CC] hover:bg-[#FFF5F5] hover:text-[#A90F16]"
        >
          <Shield className="h-4 w-4 text-[#D71920]" />
          Trung tâm Bảo mật
        </Link>
      }
    >
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Profile Overview Card */}
        <section className="cfg-card p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              {user.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.avatar_url}
                  alt={user.full_name}
                  className="h-16 w-16 rounded-2xl object-cover ring-2 ring-[#F8C9CC]"
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#D71920] text-[24px] font-bold text-white">
                  {(user.full_name || "U").slice(0, 1).toUpperCase()}
                </div>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[20px] font-bold text-[#101828]">{user.full_name}</h2>
                  <Badge tone="brand">{ROLE_LABELS[user.role] || user.role}</Badge>
                  <Badge tone={user.status === "active" ? "success" : "warning"} dot>
                    {user.status === "active" ? "Đang hoạt động" : user.status}
                  </Badge>
                  <Badge tone={savedBank ? "success" : "warning"} dot>
                    {savedBank ? `VietQR: ${savedBank.bank_short_name}` : "Chưa khai báo STK ngân hàng"}
                  </Badge>
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-[13.5px] text-[#475467]">
                  <Mail className="h-3.5 w-3.5 text-[#667085]" />
                  <span>{user.email || "Chưa gắn địa chỉ email"}</span>
                  {user.email && (
                    <span
                      className={`ml-1 inline-flex items-center gap-1 text-[11.5px] font-semibold ${
                        user.email_verified ? "text-[#16A34A]" : "text-[#D97706]"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {user.email_verified ? "Đã xác minh" : "Chưa xác minh"}
                    </span>
                  )}
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-[12px] text-[#667085]">
                  <Calendar className="h-3.5 w-3.5" />
                  Ngày tạo tài khoản: <strong className="text-[#344054]">{fmtDate(user.created_at)}</strong>
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Bank Account Declaration for Real VietQR (Required step before generating real QR) */}
        <section id="bank-account" className="cfg-card scroll-mt-20 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#FFF5F5] text-[#D71920]">
                <Landmark className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[17px] font-bold text-[#101828]">
                    Tài khoản ngân hàng nhận tiền (VietQR NAPAS 247)
                  </h3>
                  {savedBank ? (
                    <Badge tone="success" dot>
                      Sẵn sàng tạo VietQR thật
                    </Badge>
                  ) : (
                    <Badge tone="brand" dot>
                      Bắt buộc để tạo QR thu tiền
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-[13px] text-[#667085]">
                  Khai báo ngân hàng và số tài khoản thụ hưởng để hệ thống sinh mã <strong>VietQR thật</strong> có thể quét trực tiếp bằng mọi ứng dụng ngân hàng Việt Nam tại Bước 5.
                </p>
              </div>
            </div>
            {savedBank && (
              <Link
                href="/dashboard?step=5"
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#F8C9CC] bg-[#FFF5F5] px-3 text-[12.5px] font-semibold text-[#A90F16] transition hover:bg-[#FCE7E8]"
              >
                <QrCode className="h-4 w-4 text-[#D71920]" />
                Tạo VietQR ngay
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>

          {bankErr && (
            <Alert tone="danger" className="mt-4">
              {bankErr}
            </Alert>
          )}

          <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: Bank Account Form */}
            <form onSubmit={handleSaveBank} className="space-y-4 lg:col-span-7">
              <div>
                <label htmlFor="bank-search" className="mb-1.5 block text-[13.5px] font-semibold text-[#344054]">
                  Ngân hàng thụ hưởng ({banks.length} ngân hàng VietQR)
                </label>
                <input
                  id="bank-search"
                  type="text"
                  value={bankSearch}
                  onChange={(e) => setBankSearch(e.target.value)}
                  placeholder="Tìm nhanh theo tên hoặc mã (VD: Vietcombank, MB, Techcombank, BIDV...)"
                  className="mb-2 h-10 w-full rounded-[10px] border border-[#D0D5DD] bg-[#F9FAFB] px-3 text-[13px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#D71920] focus:bg-white focus:outline-none"
                />
                <div className="relative flex items-center">
                  <Building2 className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#667085]" />
                  <select
                    aria-label="Chọn ngân hàng thụ hưởng"
                    value={selectedBank?.bin || ""}
                    onChange={(e) => setSelectedBankBin(e.target.value)}
                    disabled={savingBank}
                    className="h-12 w-full rounded-[10px] border border-[#D0D5DD] bg-white pl-10 pr-3.5 text-[14px] font-medium text-[#101828] focus:border-[#D71920] focus:outline-none focus:ring-2 focus:ring-[#D71920]/15"
                  >
                    {filteredBanks.map((b) => (
                      <option key={b.bin} value={b.bin}>
                        {b.shortName} ({b.code}) · BIN {b.bin} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Số tài khoản ngân hàng"
                  name="accountNumber"
                  placeholder="VD: 0123456789"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  leftIcon={<CreditCard className="h-4 w-4" />}
                  hint="Nhập chính xác 6–25 chữ số/ký tự STK."
                  disabled={savingBank}
                />

                <Input
                  label="Tên chủ tài khoản"
                  name="accountName"
                  placeholder="VD: NGUYEN MINH QUAN"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  leftIcon={<User className="h-4 w-4" />}
                  hint="Tự chuẩn hóa không dấu in hoa chuẩn NAPAS."
                  disabled={savingBank}
                />
              </div>

              <div>
                <label htmlFor="qr-template" className="mb-1.5 block text-[13.5px] font-semibold text-[#344054]">
                  Mẫu hiển thị VietQR
                </label>
                <select
                  id="qr-template"
                  value={qrTemplate}
                  onChange={(e) =>
                    setQrTemplate(e.target.value as "compact2" | "compact" | "qr_only" | "print")
                  }
                  disabled={savingBank}
                  className="h-11 w-full rounded-[10px] border border-[#D0D5DD] bg-white px-3.5 text-[13.5px] font-medium text-[#101828] focus:border-[#D71920] focus:outline-none"
                >
                  {TEMPLATE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {savedBank ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={removingBank}
                    onClick={handleRemoveBank}
                    className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                    leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    Gỡ tài khoản ngân hàng
                  </Button>
                ) : (
                  <span className="text-[12px] text-[#667085]">
                    Thông tin được lưu an toàn và chỉ dùng sinh mã QR nhận tiền.
                  </span>
                )}
                <Button type="submit" variant="primary" loading={savingBank}>
                  {savedBank ? "Cập nhật tài khoản ngân hàng" : "Lưu tài khoản ngân hàng"}
                </Button>
              </div>
            </form>

            {/* Right: Live VietQR Preview Card */}
            <div className="flex flex-col items-center justify-center rounded-[16px] border border-[#EAECF0] bg-[#F9FAFB] p-4 text-center lg:col-span-5">
              {savedBank ? (
                <>
                  <div className="w-full max-w-[240px] overflow-hidden rounded-[14px] border border-[#EAECF0] bg-white p-2 shadow-xs">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      key={`${savedBank.bank_bin}-${savedBank.account_number}-${savedBank.template}-${qrPreviewEpoch}`}
                      src={getVietQrImageProxyUrl({
                        amount_vnd: 100000,
                        add_info: "CASHFLOW GUARD TEST",
                        template: savedBank.template,
                      })}
                      alt={`Mã VietQR thật của ${savedBank.bank_short_name} - ${savedBank.account_number}`}
                      className="h-auto w-full rounded-[8px] bg-white"
                    />
                  </div>
                  <p className="mt-3 text-[13px] font-bold text-[#101828]">
                    {savedBank.bank_short_name} · <span className="font-mono">{savedBank.account_number}</span>
                  </p>
                  <p className="text-[12px] font-medium text-[#475467]">{savedBank.account_name}</p>
                  <p className="mt-1 text-[11px] text-[#16A34A] font-semibold">
                    ✓ Mã VietQR thật (quét thử được ngay trên App Ngân hàng)
                  </p>
                </>
              ) : (
                <div className="py-6">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF5F5] text-[#D71920]">
                    <QrCode className="h-6 w-6" />
                  </div>
                  <p className="mt-3 text-[14px] font-bold text-[#101828]">Chưa khai báo tài khoản ngân hàng</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-[#667085]">
                    Điền ngân hàng, số tài khoản và tên chủ tài khoản bên cạnh rồi bấm <strong>Lưu tài khoản ngân hàng</strong> để xem trước mã VietQR thật của bạn.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Edit Profile Details */}
        <section className="cfg-card p-6">
          <div className="border-b border-[#EAECF0] pb-4">
            <h3 className="text-[16px] font-bold text-[#101828]">Thông tin tài khoản</h3>
            <p className="mt-0.5 text-[13px] text-[#667085]">
              Cập nhật họ tên hiển thị của bạn. Quyền truy cập (Role) do quản trị viên kiểm soát tại máy chủ.
            </p>
          </div>

          {profileErr && (
            <Alert tone="danger" className="mt-4">
              {profileErr}
            </Alert>
          )}

          <form onSubmit={handleSaveProfile} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Họ và tên"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              leftIcon={<User className="h-4 w-4" />}
              disabled={savingProfile}
            />
            <Input
              label="Email tài khoản"
              value={user.email || "Chưa cập nhật"}
              disabled
              leftIcon={<Mail className="h-4 w-4" />}
              hint="Liên kết hoặc quản lý phương thức đăng nhập tại Trung tâm Bảo mật."
            />
            <div className="sm:col-span-2 flex justify-end pt-1">
              <Button type="submit" variant="primary" loading={savingProfile}>
                Lưu thay đổi hồ sơ
              </Button>
            </div>
          </form>
        </section>

        {/* Password Management */}
        <section className="cfg-card p-6">
          <div className="border-b border-[#EAECF0] pb-4">
            <h3 className="text-[16px] font-bold text-[#101828]">
              {user.has_password ? "Đổi mật khẩu đăng nhập" : "Thiết lập mật khẩu bổ sung"}
            </h3>
            <p className="mt-0.5 text-[13px] text-[#667085]">
              {user.has_password
                ? "Sau khi đổi mật khẩu, mọi phiên đăng nhập trên thiết bị khác sẽ tự động bị thu hồi."
                : "Tài khoản hiện đăng nhập qua OAuth. Bạn có thể thiết lập thêm mật khẩu để tăng phương án dự phòng trước khi hủy liên kết Google."}
            </p>
          </div>

          {passwordErr && (
            <Alert tone="danger" className="mt-4">
              {passwordErr}
            </Alert>
          )}

          <form onSubmit={handleSavePassword} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {user.has_password && (
              <div className="sm:col-span-2">
                <PasswordInput
                  label="Mật khẩu hiện tại"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  leftIcon={<KeyRound className="h-4 w-4" />}
                  disabled={savingPassword}
                />
              </div>
            )}
            <PasswordInput
              label="Mật khẩu mới"
              autoComplete="new-password"
              placeholder="Tối thiểu 8 ký tự (chữ và số)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              leftIcon={<KeyRound className="h-4 w-4" />}
              disabled={savingPassword}
            />
            <PasswordInput
              label="Xác nhận mật khẩu mới"
              autoComplete="new-password"
              placeholder="Nhập lại mật khẩu mới"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              leftIcon={<KeyRound className="h-4 w-4" />}
              disabled={savingPassword}
            />
            <div className="sm:col-span-2 flex justify-end pt-1">
              <Button type="submit" variant="primary" loading={savingPassword}>
                {user.has_password ? "Cập nhật mật khẩu" : "Thiết lập mật khẩu"}
              </Button>
            </div>
          </form>
        </section>
      </div>
    </AppShell>
  );
}
