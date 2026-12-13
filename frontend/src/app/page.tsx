import Link from "next/link";
import QRCode from "qrcode";
import { vietqrPayload } from "@/lib/vietqr";

// Landing page. Every figure here is the simulated demo scenario from the API contract, labelled as such.
const STEPS = [
  { t: "Đọc tin nhắn", d: "Dán tin Zalo hoặc ảnh chụp đoạn chat. Tên và số điện thoại của khách được che trước khi xử lý." },
  { t: "Duyệt lời hẹn", d: "Số tiền, ngày hẹn và hóa đơn được tách ra, kèm câu gốc làm căn cứ. Khoản chưa rõ chờ bạn sửa và xác nhận." },
  { t: "Dự báo dòng tiền", d: "Số dư 7 ngày tới theo lời hẹn đã duyệt, cùng kịch bản khách trả chậm." },
  { t: "Thu tiền qua QR", d: "Tạo mã VietQR cho từng khoản. Tiền về là số dư, công nợ và dự báo cập nhật ngay." },
];

const FEATURES = [
  { t: "Câu gốc bên cạnh con số", d: "Mỗi khoản trích xuất hiện cùng đoạn tin nhắn sinh ra nó, để bạn đối chiếu trong một cái nhìn." },
  { t: "Không đoán thay bạn", d: "“Tuần sau”, “trả một phần” được giữ ở trạng thái chờ xác nhận, không lặng lẽ đưa vào dự báo." },
  { t: "Nếu khách trả chậm", d: "Chọn một lời hẹn, đẩy lùi vài ngày, xem ngay ngày nào quỹ âm và âm bao nhiêu." },
  { t: "Không cộng trùng", d: "Tiền đã về được trừ khỏi lời hẹn tương ứng. Giao dịch lặp chỉ được tính một lần." },
  { t: "Đối soát rõ ràng", d: "Sai mã thanh toán bị từ chối, sai số tiền vào hàng chờ đối soát. Không có lỗi im lặng." },
  { t: "Che dữ liệu cá nhân", d: "Tên và số điện thoại được thay bằng mã trước khi tin nhắn rời máy, và bạn xem được bản đã che." },
];

const CASES = [
  { t: "Hẹn mơ hồ", d: "“Phần còn lại tuần sau” không có ngày cụ thể.", b: "Chờ xác nhận", k: "warn" },
  { t: "Trả một phần", d: "Khách chuyển 20 triệu cho hóa đơn 45 triệu.", b: "Đã trả một phần", k: "warn" },
  { t: "Sai mã thanh toán", d: "Nội dung chuyển khoản không khớp mã QR nào.", b: "Không ghi nhận", k: "err" },
  { t: "Sai số tiền", d: "Số tiền về khác số tiền trên mã QR.", b: "Vào hàng chờ đối soát", k: "err" },
  { t: "Giao dịch lặp", d: "Cùng một giao dịch được báo về hai lần.", b: "Chỉ tính một lần", k: "ok" },
  { t: "Không đọc được tin", d: "Tin nhắn quá ngắn hoặc không có số tiền.", b: "Cho phép nhập tay", k: "" },
];

const FAQ = [
  { q: "Tin nhắn của khách có bị gửi đi đâu không?", a: "Tên và số điện thoại được thay bằng mã trước khi xử lý, và bạn xem được bản đã che. Ảnh chụp đoạn chat được đọc ngay trên máy bạn." },
  { q: "Ứng dụng có tự chuyển tiền không?", a: "Không. Bản này chỉ mô phỏng việc khách thanh toán để minh hoạ cách số dư và công nợ cập nhật. Không có tiền thật nào được chuyển." },
  { q: "Khách quét mã QR bằng app nào?", a: "Mã theo chuẩn VietQR nên quét được bằng ứng dụng ngân hàng hỗ trợ VietQR. Trong bản demo, tài khoản nhận là tài khoản mẫu." },
  { q: "Nếu số tiền hoặc ngày đọc ra bị sai?", a: "Mọi khoản đều là bản nháp cho tới khi bạn xác nhận. Bạn sửa số tiền, ngày và hóa đơn ngay cạnh câu gốc trong tin nhắn." },
  { q: "Dự báo tính những khoản nào?", a: "Số dư hiện có, các lời hẹn đã duyệt (giới hạn theo số còn nợ) và các khoản phải trả còn mở. Khoản chưa rõ ngày không được tính." },
];

function Tour({ qr }: { qr: string }) {
  return (
    <section className="sect">
      <h2>Ba màn hình, một luồng việc</h2>
      <div className="tour">
        <div>
          <h3>Duyệt lời hẹn</h3>
          <p>Dán tin nhắn, đọc ảnh chụp đoạn chat hoặc lấy tin từ Zalo. Mỗi khoản hiện cùng câu gốc, bạn sửa rồi xác nhận.</p>
          <ul><li>Che tên, số điện thoại trước khi xử lý</li><li>Tách nhiều đợt trả trong một tin</li><li>Đọc hóa đơn nhà cung cấp từ PDF hoặc ảnh</li></ul>
          <Link href="/review">Mở màn hình duyệt →</Link>
        </div>
        <div className="tour-art">
          <p className="mock-bubble">Thứ Sáu này trả trước 20 triệu, phần còn lại tuần sau</p>
          <div className="chip-row"><span className="badge ok">20.000.000 ₫ · 11/12 · Đã duyệt</span><span className="badge warn">25.000.000 ₫ · Chờ xác nhận</span></div>
        </div>
      </div>
      <div className="tour flip">
        <div>
          <h3>Dòng tiền và công nợ</h3>
          <p>Biết ngày nào quỹ âm, âm bao nhiêu, và vì khoản nào. Thử đẩy lùi một lời hẹn để xem rủi ro trả chậm.</p>
          <ul><li>Dự báo từng ngày kèm lý do thay đổi</li><li>Tiến độ thu của từng hóa đơn</li><li>Gợi ý nhập hàng theo tồn kho và quỹ</li></ul>
          <Link href="/dashboard">Mở bảng dòng tiền →</Link>
        </div>
        <div className="tour-art">
          <ol className="mini-days">
            <li><span>T5 10/12</span><b>30.000.000 ₫</b></li>
            <li><span>T6 11/12 · khách trả</span><b className="in">+20.000.000 ₫</b></li>
            <li><span>T7 12/12 · trả nhà cung cấp</span><b className="out">−60.000.000 ₫</b></li>
            <li className="low"><span>Số dư thấp nhất</span><b className="out">−10.000.000 ₫</b></li>
          </ol>
        </div>
      </div>
      <div className="tour">
        <div>
          <h3>Thu tiền qua QR</h3>
          <p>Tạo mã VietQR cho đúng khoản cần thu. Khi tiền về, số dư, công nợ và dự báo cập nhật cùng lúc.</p>
          <ul><li>Mã thanh toán riêng cho từng khoản</li><li>Sai mã, sai số tiền được giữ lại để kiểm tra</li><li>Sao kê ghi đúng một dòng cho mỗi giao dịch</li></ul>
          <Link href="/dashboard">Thử tạo mã QR →</Link>
        </div>
        <div className="tour-art qr-art">
          <span className="qr-img" dangerouslySetInnerHTML={{ __html: qr }} />
          <div><strong>20.000.000 ₫</strong><span className="muted">Nội dung CFG0001 · INV-001</span><span className="badge ok">Đã thanh toán</span></div>
        </div>
      </div>
      <p className="muted">Hình minh hoạ dùng dữ liệu giả lập.</p>
    </section>
  );
}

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

export default async function Home() {
  const qr = await QRCode.toString(vietqrPayload(20_000_000, "CFG0001"), { type: "svg", margin: 0 });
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

      <Tour qr={qr} />

      <section className="sect">
        <h2>Làm ít việc tay hơn, nhưng không mất quyền quyết định</h2>
        <div className="feat">
          {FEATURES.map((f) => <div key={f.t}><strong>{f.t}</strong><p>{f.d}</p></div>)}
        </div>
      </section>

      <section className="sect">
        <h2>Tình huống khó, xử lý rõ ràng</h2>
        <div className="cases">
          {CASES.map((c) => <div key={c.t}><strong>{c.t}</strong><p>{c.d}</p><span className={`badge ${c.k}`}>{c.b}</span></div>)}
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

      <section className="sect">
        <h2>Câu hỏi thường gặp</h2>
        <div className="faq">
          {FAQ.map((f) => <details key={f.q} className="card"><summary>{f.q}</summary><p>{f.a}</p></details>)}
        </div>
      </section>

      <section className="cta">
        <h2>Bắt đầu từ một tin nhắn.</h2>
        <Link className="btn light" href="/review">Mở màn hình duyệt lời hẹn</Link>
      </section>

      <footer className="foot">
        <span className="brand"><i aria-hidden />CashFlow Guard</span>
        <nav><Link href="/review">Duyệt lời hẹn</Link><Link href="/dashboard">Dòng tiền</Link><Link href="/login">Tài khoản</Link></nav>
      </footer>
    </>
  );
}
