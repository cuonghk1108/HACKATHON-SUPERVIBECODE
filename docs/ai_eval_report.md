# AI04 · Đánh giá M01–M20

Võ Xuân Cường · CashFlow Guard AI · 2026-12-12T20:50:56.695703+07:00

Chế độ local. Đo qua FastAPI TestClient trên 20 tin giả lập, mỗi tin một lần. Thời gian gồm xử lý HTTP trong tiến trình.

| Chỉ số | Đạt / tổng |
|---|---:|
| Tin khớp toàn bộ số tiền | 20/20 |
| Đợt đúng ngày cụ thể | 17/17 |
| Đợt cần duyệt giữ đúng ngày và trạng thái | 7/7 |
| Thẻ PII khớp văn bản chuẩn | 12/12 |
| Số 8 chữ số được giữ nguyên | 2/2 |
| Tin khớp toàn bộ trường nghiệp vụ | 20/20 |

Thời gian trung bình 7.73 ms/tin. Phí API quy đổi cho 100 tin: 0 VNĐ. Chỉ tính phí nhà cung cấp.

| Tin | Nhóm | Khớp | ms |
|---|---|---|---:|
| M01 | Chuẩn | Đạt | 23.10 |
| M02 | Chuẩn | Đạt | 7.86 |
| M03 | Chuẩn | Đạt | 7.53 |
| M04 | Chuẩn | Đạt | 7.32 |
| M05 | Chia đợt | Đạt | 7.50 |
| M06 | Chia đợt | Đạt | 6.83 |
| M07 | Chia đợt | Đạt | 6.71 |
| M08 | Chia đợt | Đạt | 6.59 |
| M09 | Mơ hồ | Đạt | 6.88 |
| M10 | Mơ hồ | Đạt | 6.68 |
| M11 | Mơ hồ | Đạt | 5.76 |
| M12 | Mơ hồ | Đạt | 7.00 |
| M13 | Có PII | Đạt | 6.10 |
| M14 | Có PII | Đạt | 7.67 |
| M15 | Có PII | Đạt | 7.53 |
| M16 | Có PII | Đạt | 6.90 |
| M17 | Điều kiện | Đạt | 6.25 |
| M18 | Đổi hẹn | Đạt | 7.71 |
| M19 | Không hẹn | Đạt | 5.96 |
| M20 | Tranh chấp | Đạt | 6.76 |
