import Link from "next/link";

// Landing page. Every figure here is the simulated demo scenario from the API contract, labelled as such.
const STEPS = [
  { t: "Đọc tin nhắn", d: "Dán tin Zalo, ảnh chụp đoạn chat hoặc tin từ Official Account. Số điện thoại và tên được che trước khi gửi AI." },
  { t: "Duyệt lời hẹn", d: "AI tách số tiền, ngày hẹn và hóa đơn, kèm câu gốc làm căn cứ. Khoản mơ hồ chờ bạn sửa và xác nhận." },
  { t: "Dự báo dòng tiền", d: "Số dư 7 đến 30 ngày tới theo lời hẹn đã duyệt, cùng kịch bản khách trả chậm." },
  { t: "Thu tiền qua QR", d: "Tạo mã VietQR cho từng khoản. Tiền về là số dư, công nợ và dự báo cập nhật ngay." },
];

const FEATURES = [
  { t: "Câu gốc bên cạnh con số", d: "Mỗi khoản trích xuất hiện cùng đoạn tin nhắn sinh ra nó, để bạn đối chiếu trong một cái nhìn." },
  { t: "Không đoán thay bạn", d: "“Tuần sau”, “trả một phần” được giữ ở trạng thái chờ xác nhận, không lặng lẽ đưa vào dự báo." },
  { t: "What-if trả chậm", d: "Chọn một lời hẹn, đẩy lùi vài ngày, xem ngay ngày nào quỹ âm và âm bao nhiêu." },
  { t: "Không cộng trùng", d: "Tiền đã về được trừ khỏi lời hẹn tương ứng. Sự kiện thanh toán lặp chỉ được tính một lần." },
  { t: "Đối soát rõ ràng", d: "Sai mã thanh toán bị từ chối, sai số tiền vào hàng chờ đối soát. Không có lỗi im lặng." },
  { t: "Che dữ liệu cá nhân", d: "Tên và số điện thoại được thay bằng mã trước khi tin nhắn rời máy, và bạn xem được bản đã che." },
];

function Mock() {
  return (
    <div className="mock" aria-label="Ví dụ giao diện với dữ liệu giả lập">
      <div className="mock-bar"><i /><i /><i /></div>
      <div className="mock-body">
        <p className="mock-who">Khách hàng · Zalo</p>
        <p className="mock-bubble">Thứ Sáu này chị Lan trả trước 20 triệu, phần còn lại tuần sau</p>
        <div className="mock-promise">
          <div><span>Số tiền</span><strong>20.000.000 ₫</strong></div>
          <div><span>Ngày hẹn</span><strong>11/12/2026</strong></div>
          <div><span>Hóa đơn</span><strong>INV-001</strong></div>
          <span className="badge ok">Đã duyệt</span>
        </div>
        <div className="mock-chart">
          <div className="mock-chart-head"><span>Dự báo 7 ngày</span><strong>Thiếu 10.000.000 ₫ · 12/12</strong></div>
          <svg viewBox="0 0 320 90" preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id="mk" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--go)" stopOpacity=".25" /><stop offset=".62" stopColor="var(--go)" stopOpacity=".04" />
                <stop offset=".62" stopColor="var(--neg)" stopOpacity=".06" /><stop offset="1" stopColor="var(--neg)" stopOpacity=".25" />
              </linearGradient>
            </defs>
            <path d="M0 22 L53 22 L106 8 L160 70 L213 70 L266 70 L320 70 L320 90 L0 90Z" fill="url(#mk)" />
            <line x1="0" x2="320" y1="56" y2="56" stroke="var(--ink)" strokeWidth="1" strokeDasharray="3 3" />
            <path d="M0 22 L53 22 L106 8 L160 70 L213 70 L266 70 L320 70" fill="none" stroke="var(--ink)" strokeWidth="2" />
          </svg>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <section className="hero">
        <div>
          <h1>Biết trước ngày thiếu tiền, trước khi nó đến.</h1>
          <p className="lede">CashFlow Guard đọc lời hẹn trả tiền trong tin nhắn của khách, gắn vào hóa đơn và dự báo dòng tiền cho quán ăn, quán cà phê và cửa hàng F&amp;B nhỏ.</p>
          <div className="row">
            <Link className="btn" href="/review">Thử với tin nhắn mẫu</Link>
            <Link className="btn ghost" href="/dashboard">Xem bảng dòng tiền</Link>
          </div>
          <p className="muted">Bản demo hackathon. Mọi số liệu và thanh toán là giả lập.</p>
        </div>
        <Mock />
      </section>

      <section className="sect">
        <h2>Từ tin nhắn đến tiền về tài khoản</h2>
        <ol className="flow">
          {STEPS.map((s) => <li key={s.t}><strong>{s.t}</strong><p>{s.d}</p></li>)}
        </ol>
      </section>

      <section className="sect">
        <h2>Làm ít việc tay hơn, nhưng không mất quyền quyết định</h2>
        <div className="feat">
          {FEATURES.map((f) => <div key={f.t}><strong>{f.t}</strong><p>{f.d}</p></div>)}
        </div>
      </section>

      <section className="sect story">
        <div>
          <h2>Một tuần của quán, trong ba con số</h2>
          <p>Quán có 30 triệu trong tài khoản, phải trả nhà cung cấp 60 triệu ngày 12/12, và đang chờ khách thanh toán hóa đơn 45 triệu. Khách nhắn sẽ trả trước 20 triệu.</p>
          <p className="muted">Kịch bản demo với dữ liệu giả lập.</p>
        </div>
        <dl>
          <div><dt>Trước</dt><dd>Số dư 30.000.000 ₫</dd><dd>Công nợ 45.000.000 ₫</dd></div>
          <div className="go"><dt>Sau khi khách quét QR 20 triệu</dt><dd>Số dư 50.000.000 ₫</dd><dd>Còn phải thu 25.000.000 ₫</dd></div>
        </dl>
      </section>

      <section className="cta">
        <h2>Bắt đầu từ một tin nhắn.</h2>
        <Link className="btn light" href="/review">Mở màn hình duyệt lời hẹn</Link>
      </section>

      <footer className="foot">
        <span className="brand"><i aria-hidden />CashFlow Guard</span>
        <nav><Link href="/review">Duyệt lời hẹn</Link><Link href="/dashboard">Dòng tiền</Link><Link href="/login">Tài khoản</Link></nav>
        <span className="muted">Dự án hackathon 12/2026 · Dữ liệu giả lập, không chuyển tiền thật.</span>
      </footer>
    </>
  );
}
