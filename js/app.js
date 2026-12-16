// ============================================================
        // 1. QUẢN LÝ TÀI NGUYÊN ẢNH & FALLBACK SVG (KHÔNG BAO GIỜ LỖI ẢNH)
        // ============================================================

        // ============================================================
        // CINESTAR SQL SERVER - ĐỒNG BỘ GHẾ GIỮA NHIỀU THIẾT BỊ
        // Ứng dụng phải được mở qua Node.js backend (không mở index.html trực tiếp).
        // ============================================================
        const CINESTAR_REMOTE_BOOKED = {};
        const CINESTAR_API = {
            async request(path, options = {}) {
                const response = await fetch(`/api${path}`, {
                    ...options,
                    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data.message || `API lỗi (${response.status})`);
                return data;
            },
            async refreshSeats() {
                const data = await this.request('/seats');
                const next = {};
                (data.seats || []).forEach(x => {
                    (next[x.showtimeId] ||= []).push(x.seatCode);
                });
                let changed = false;
                const keys = new Set([...Object.keys(CINESTAR_REMOTE_BOOKED), ...Object.keys(next)]);
                keys.forEach(k => {
                    const a = [...(CINESTAR_REMOTE_BOOKED[k] || [])].sort().join(',');
                    const b = [...(next[k] || [])].sort().join(',');
                    if (a !== b) changed = true;
                    CINESTAR_REMOTE_BOOKED[k] = next[k] || [];
                });
                if (changed && (state.view === 'seats' || state.adminSubView === 'sales' || state.adminSubView === 'rooms')) renderApp();
            },
            async bootstrap() {
                // Chỉ nhập bổ sung dữ liệu cũ một lần; không xóa dữ liệu đang có trên SQL Server.
                await this.request('/bootstrap', {
                    method: 'POST',
                    body: JSON.stringify({
                        showtimes: state.showtimes,
                        bookedSeatsByShowtime: state.bookedSeatsByShowtime,
                        tickets: state.tickets
                    })
                });
                await this.refreshSeats();
            }
        };

        const localAssetMap = {};
        let chartInstances = {};
        let qrCountdownInterval = null;

        // Chuẩn hóa đường dẫn tệp (loại bỏ dấu & tiền tố thư mục gốc để khớp linh hoạt)
        function normalizeAssetKey(path) {
            return String(path || '')
                .replace(/\\/g, '/')
                .replace(/^\/+/, '')
                .replace(/^Ảnh\s*-\s*Logo\//i, '')
                .trim()
                .toLowerCase();
        }

        // Trả về URL ảnh: ưu tiên ảnh người dùng nạp cục bộ, fallback về đường dẫn tương đối
        function getAssetSrc(relativePath) {
            const key = normalizeAssetKey(relativePath);
            if (localAssetMap[key]) return localAssetMap[key];
            const fileNameOnly = key.split('/').pop();
            if (localAssetMap[fileNameOnly]) return localAssetMap[fileNameOnly];

            // Dùng tên thư mục ASCII để tránh lỗi đường dẫn tiếng Việt trên Windows/ZIP.
            const folderMap = {
                'banner': 'banner',
                'thể loại phim': 'genres',
                'phim đang chiếu': 'now-showing',
                'phim sắp chiếu': 'coming-soon',
                'logo': 'logo'
            };
            const parts = String(relativePath || '').replace(/\\/g, '/').split('/');
            const folder = folderMap[(parts.shift() || '').toLowerCase()];
            return folder ? `assets/${folder}/${parts.join('/')}` : `assets/${relativePath}`;
        }

        // Xử lý nạp thư mục "Ảnh - Logo" từ máy tính người dùng
        function handleLocalFolderUpload(event) {
            try {
                const files = Array.from(event.target.files || []);
                if (!files.length) return;

                let loadedCount = 0;
                files.forEach(file => {
                    if (!file.type.startsWith('image/') && !/\.(avif|webp|png|jpe?g|svg)$/i.test(file.name)) return;
                    const blobUrl = URL.createObjectURL(file);
                    const rel = file.webkitRelativePath || file.name;
                    const parts = rel.split('/');
                    // Lưu theo nhiều mức khóa để khớp chính xác dù người dùng chọn thư mục cha hay con
                    localAssetMap[normalizeAssetKey(rel)] = blobUrl;
                    if (parts.length >= 2) {
                        localAssetMap[normalizeAssetKey(parts.slice(-2).join('/'))] = blobUrl;
                    }
                    localAssetMap[file.name.toLowerCase()] = blobUrl;
                    loadedCount++;
                });

                const lbl = document.getElementById('folder-loader-label');
                if (lbl) lbl.textContent = `Đã nạp ${loadedCount} ảnh từ máy ✓`;
                renderFooterAssets();
                renderHeader();
                renderApp();
                showToast(`Đã nạp thành công ${loadedCount} tệp hình ảnh từ thư mục máy tính!`);
            } catch (err) {
                console.error('Lỗi nạp thư mục ảnh:', err);
                showToast('Không thể nạp thư mục ảnh. Vui lòng thử lại!', 'error');
            }
        }

        // Tạo ảnh SVG Data-URI dự phòng khi chưa nạp thư mục cục bộ
        function svgToDataUri(svgStr) {
            return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svgStr.trim());
        }

        function escapeXml(str) {
            return String(str || '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
        }

        function buildFallbackSvg(type, p1 = '', p2 = '', p3 = '#1e293b', p4 = '#0f172a', p5 = '') {
            if (type === 'logo') {
                return svgToDataUri(`
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 80">
                        <circle cx="34" cy="24" r="14" fill="#8b2626" stroke="#f5f5f5" stroke-width="2"/>
                        <circle cx="34" cy="24" r="4" fill="#fff"/>
                        <circle cx="66" cy="22" r="16" fill="#8b2626" stroke="#f5f5f5" stroke-width="2"/>
                        <circle cx="66" cy="22" r="4" fill="#fff"/>
                        <rect x="20" y="36" width="58" height="28" rx="6" fill="#e5e7eb" stroke="#3b2f2f" stroke-width="2"/>
                        <path d="M22 50 Q55 44 92 66" fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round"/>
                        <path d="M22 50 Q55 44 92 66" fill="none" stroke="#3b2f2f" stroke-width="2" stroke-dasharray="4 4"/>
                        <text x="92" y="34" fill="#cbd5e1" font-family="Georgia,serif" font-style="italic" font-weight="700" font-size="24">Cine</text>
                        <text x="104" y="60" fill="#38bdf8" font-family="Georgia,serif" font-style="italic" font-weight="800" font-size="28">Star</text>
                    </svg>
                `);
            }
            if (type === 'screen') {
                return svgToDataUri(`
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 80">
                        <defs>
                            <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stop-color="#f59e0b"/>
                                <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
                            </linearGradient>
                        </defs>
                        <path d="M20 26 Q400 0 780 26 L750 76 Q400 54 50 76 Z" fill="url(#sg)"/>
                        <path d="M20 26 Q400 0 780 26" fill="none" stroke="#fcd34d" stroke-width="6" stroke-linecap="round"/>
                    </svg>
                `);
            }
            if (type === 'fb' || type === 'ig' || type === 'yt') {
                const map = {
                    fb: { bg: '#1877F2', txt: 'f' },
                    ig: { bg: '#E1306C', txt: 'IG' },
                    yt: { bg: '#FF0000', txt: '▶' }
                }[type];
                return svgToDataUri(`
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
                        <circle cx="20" cy="20" r="19" fill="${map.bg}"/>
                        <text x="20" y="26" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="800" font-size="16">${map.txt}</text>
                    </svg>
                `);
            }
            if (type === 'vietqr' || type === 'vnpay' || type === 'momo') {
                const map = {
                    vietqr: { bg: '#0b4f9c', fg: '#ffffff', txt: 'VietQR' },
                    vnpay: { bg: '#e11d48', fg: '#ffffff', txt: 'VNPAY' },
                    momo: { bg: '#a50064', fg: '#ffffff', txt: 'momo' }
                }[type];
                return svgToDataUri(`
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 110 36">
                        <rect width="110" height="36" rx="8" fill="${map.bg}"/>
                        <text x="55" y="23" text-anchor="middle" fill="${map.fg}" font-family="sans-serif" font-weight="800" font-size="15">${map.txt}</text>
                    </svg>
                `);
            }
            if (type === 'qr') {
                const seed = String(p1 || 'CINESTAR');
                let cells = '';
                for (let r = 0; r < 11; r++) {
                    for (let c = 0; c < 11; c++) {
                        const isCorner = (r < 3 && c < 3) || (r < 3 && c > 7) || (r > 7 && c < 3);
                        const hash = ((r * 13 + c * 7 + seed.charCodeAt((r + c) % seed.length)) % 3) === 0;
                        if (isCorner || hash) {
                            cells += `<rect x="${12 + c * 12}" y="${12 + r * 12}" width="10" height="10" rx="1.5" fill="#111827"/>`;
                        }
                    }
                }
                return svgToDataUri(`
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
                        <rect width="160" height="160" rx="10" fill="#ffffff"/>
                        ${cells}
                    </svg>
                `);
            }
            if (type === 'banner' || type === 'genre') {
                const w = type === 'banner' ? 1200 : 400;
                const h = type === 'banner' ? 460 : 180;
                return svgToDataUri(`
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
                        <defs>
                            <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stop-color="${p3 || '#1e3a8a'}"/>
                                <stop offset="100%" stop-color="${p4 || '#0f172a'}"/>
                            </linearGradient>
                        </defs>
                        <rect width="${w}" height="${h}" fill="url(#bg)"/>
                        <circle cx="${w * 0.8}" cy="${h * 0.3}" r="${h * 0.45}" fill="#ffffff" fill-opacity="0.08"/>
                        <text x="50%" y="48%" text-anchor="middle" fill="#ffffff" fill-opacity="0.22" font-family="sans-serif" font-weight="900" font-size="${type === 'banner' ? 68 : 26}">${escapeXml(p1)}</text>
                        <text x="50%" y="64%" text-anchor="middle" fill="#ffffff" fill-opacity="0.18" font-family="sans-serif" font-weight="600" font-size="${type === 'banner' ? 24 : 14}">${escapeXml(p2)}</text>
                    </svg>
                `);
            }
            // Mặc định: poster phim
            return svgToDataUri(`
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450">
                    <defs>
                        <linearGradient id="pg" x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0%" stop-color="${p3 || '#334155'}"/>
                            <stop offset="100%" stop-color="${p4 || '#0f172a'}"/>
                        </linearGradient>
                    </defs>
                    <rect width="300" height="450" fill="url(#pg)"/>
                    <circle cx="150" cy="145" r="78" fill="#ffffff" fill-opacity="0.1"/>
                    <rect x="20" y="20" width="56" height="26" rx="6" fill="#e61919"/>
                    <text x="48" y="38" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="800" font-size="13">${escapeXml(p5 || '2D')}</text>
                    <text x="150" y="270" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-weight="900" font-size="22">${escapeXml(p1.slice(0, 20))}</text>
                    <text x="150" y="302" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-weight="600" font-size="14">${escapeXml(p1.slice(20, 42))}</text>
                    <text x="150" y="408" text-anchor="middle" fill="#fde047" font-family="sans-serif" font-weight="700" font-size="13">KHỞI CHIẾU: ${escapeXml(p2)}</text>
                </svg>
            `);
        }

        function applyImgFallback(imgEl, type, p1 = '', p2 = '', p3 = '', p4 = '', p5 = '') {
            if (!imgEl || imgEl.dataset.fbApplied) return;
            imgEl.dataset.fbApplied = '1';
            imgEl.src = buildFallbackSvg(type, p1, p2, p3, p4, p5);
        }

        // Tiện ích tính giờ chiếu & giá vé 2D theo ngày/giờ
        function timeToMinutes(hhmm) {
            const [h, m] = String(hhmm || '00:00').split(':').map(Number);
            return (h || 0) * 60 + (m || 0);
        }

        function calcEndTime(startTime, durationMin) {
            const total = timeToMinutes(startTime) + Number(durationMin || 110) + 15; // +15 phút dọn phòng
            const h = Math.floor(total / 60) % 24;
            const m = total % 60;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        }

        function isWeekendDate(dateStr) {
            // 12-12-2026 là Thứ 7, 13-12-2026 là Chủ nhật
            return dateStr === '12-12-2026' || dateStr === '13-12-2026';
        }

        function calcDefaultBasePrice(dateStr, startTime, format = '2D') {
            const h = parseInt(String(startTime || '16:00').split(':')[0], 10);
            const wk = isWeekendDate(dateStr);
            let base = 70000;
            if (!wk) base = h < 12 ? 55000 : h >= 18 ? 80000 : 70000;
            else base = h < 12 ? 70000 : h >= 18 ? 90000 : 80000;
            if (format === '3D') base += 25000;
            if (format === 'IMAX') base += 50000;
            return base;
        }

        // ============================================================
        // 2. DỮ LIỆU MẪU (15 PHIM ĐANG CHIẾU + 8 SẮP CHIẾU, LỊCH CHIẾU, 3 TÀI KHOẢN)
        // ============================================================
        const AVAILABLE_DATES = ['10-12-2026', '11-12-2026', '12-12-2026', '13-12-2026', '14-12-2026', '15-12-2026'];
        const ROOM_LIST = Array.from({ length: 11 }, (_, i) => i + 1);
        const TOTAL_SEATS_PER_ROOM = 214; // 11 hàng x 18 ghế + 16 ghế Sweetbox

        const ROLE_META = {
            admin: { id: 'admin', name: 'Admin', color: '#e61919' },
            staff: { id: 'staff', name: 'Nhân viên bán vé', color: '#10b981' },
            user: { id: 'user', name: 'Khách hàng', color: '#8b5cf6' }
        };

        const BANNERS = [
            { img: 'banner/trangchu.jpg', movieId: 1, title: 'TRẠI GIAM HẠNH PHÚC', sub: 'Tâm lý, tình cảm • Khởi chiếu 20/11/2026 tại hệ thống CineStar', c1: '#4a3728', c2: '#1a1412' },
            { img: 'banner/ngayconconme.webp', movieId: 3, title: 'NGÀY CON CÒN MẸ', sub: 'Câu chuyện gia đình chạm đến trái tim hàng triệu khán giả Việt', c1: '#7c2d12', c2: '#27120c' },
            { img: 'banner/dautruong.webp', movieId: 12, title: 'ĐẤU TRƯỜNG SINH TỬ', sub: 'Hành động kịch tính nghẹt thở • Trải nghiệm âm thanh IMAX đỉnh cao', c1: '#1e3a5f', c2: '#0b1320' }
        ];

        const GENRE_CARDS = [
            { id: 'all', label: 'Tất cả thể loại', img: 'thể loại phim/theloai.jpg', c1: '#2563eb', c2: '#1e1b4b' },
            { id: 'hanhdong', label: 'Hành động', img: 'thể loại phim/hanhdong1.jpg', c1: '#b91c1c', c2: '#290d0d' },
            { id: 'kinhdi', label: 'Kinh dị', img: 'thể loại phim/kinhdi.jpg', c1: '#4c1d95', c2: '#0f071f' },
            { id: 'hai', label: 'Tâm lý & Hài', img: 'thể loại phim/phimhai.jpg', c1: '#d97706', c2: '#451a03' }
        ];

        const DEFAULT_MOVIES = [
            // 15 PHIM ĐANG CHIẾU
            { id: 1, status: 'now_showing', category: 'hai', title: 'TRẠI GIAM HẠNH PHÚC-T16', shortTitle: 'Trại Giam Hạnh Phúc', img: 'phim đang chiếu/traigiam.avif', age: 'T16', format: '2D', genre: 'Tâm lý, tình cảm', duration: '127 phút', durationMin: 127, country: 'Việt Nam', director: 'Nguyễn Quang Dũng', cast: 'Thái Hòa, Kaity Nguyễn, Kiều Minh Tuấn', releaseDate: '20/11/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Một câu chuyện nhân văn, cảm động và đầy tiếng cười xảy ra tại một trại giam đặc biệt nơi những con người lầm lỡ tìm thấy cơ hội làm lại cuộc đời.', c1: '#3f4f3c', c2: '#1c241b' },
            { id: 2, status: 'now_showing', category: 'hai', title: 'BẮT CÁ BA TAY-T16', shortTitle: 'Bắt Cá Ba Tay', img: 'phim đang chiếu/batca3tay.avif', age: 'T16', format: '2D', genre: 'Tâm lý, tình cảm', duration: '119 phút', durationMin: 119, country: 'Việt Nam', director: 'Như Trang', cast: 'Thúy Ngân, Steven Nguyễn, Ngô Kiến Huy, Otis', releaseDate: '04/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Trong BẮT CÁ BA TAY, sau một lần cầu duyên, Yên (Thúy Ngân) bất ngờ chứng kiến cả ba người yêu cũ là Tùng (Steven Nguyễn), Phong (Ngô Kiến Huy) và Minh (Otis) đồng loạt muốn nối lại tình xưa. Đứng trước ba chàng trai với ba tính cách khác biệt, Yên quyết định cho cả ba cơ hội cùng lúc.', c1: '#ec4899', c2: '#831843' },
            { id: 3, status: 'now_showing', category: 'hai', title: 'NGÀY CON CÒN MẸ-T16', shortTitle: 'Ngày Con Còn Mẹ', img: 'phim đang chiếu/ngayconconme.avif', age: 'T16', format: '2D', genre: 'Tâm lý, tình cảm', duration: '112 phút', durationMin: 112, country: 'Việt Nam', director: 'Lê Thanh Sơn', cast: 'Hồng Đào, Phương Anh Đào, Tuấn Trần', releaseDate: '11/11/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Hành trình chữa lành vết thương gia đình đầy xúc động giữa người mẹ tần tảo và cô con gái bướng bỉnh trước những biến cố bất ngờ.', c1: '#b45309', c2: '#451a03' },
            { id: 4, status: 'now_showing', category: 'kinhdi', title: 'MẸ MÌN-T18', shortTitle: 'Mẹ Mìn', img: 'phim đang chiếu/memin.avif', age: 'T18', format: '2D', genre: 'Kinh dị, tâm linh', duration: '113 phút', durationMin: 113, country: 'Việt Nam', director: 'Trần Hữu Tấn', cast: 'Thanh Hương, Quang Tuấn, Hoàng Yến Chibi', releaseDate: '02/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 18 tuổi trở lên (18+)', description: 'Bí ẩn rùng rợn về lời đồn đại trong ngôi làng cổ ven sông khiến những đứa trẻ đột ngột biến mất không dấu vết vào mỗi đêm trăng tròn.', c1: '#7f1d1d', c2: '#1f0707' },
            { id: 5, status: 'now_showing', category: 'hai', title: 'HEXED: THẾ GIỚI PHÉP THUẬT-P', shortTitle: 'Hexed: Thế Giới Phép Thuật', img: 'phim đang chiếu/thegioiphepthuat.avif', age: 'P', format: '2D', genre: 'Hoạt hình, phiêu lưu', duration: '110 phút', durationMin: 110, country: 'Mỹ', director: 'Josie Trinidad', cast: 'Lồng tiếng Việt & Phụ đề', releaseDate: '27/11/2026', ageWarning: 'Phim được phép phổ biến đến người xem ở mọi độ tuổi', description: 'Chuyến phiêu lưu kỳ ảo của cô bé học việc phép thuật tại vương quốc huyền bí với hàng loạt phép màu sống động và sinh vật đáng yêu.', c1: '#6d28d9', c2: '#1e1b4b' },
            { id: 6, status: 'now_showing', category: 'hanhdong', title: 'GODZILLA TRỪ KHÔNG-T16', shortTitle: 'Godzilla Trừ Không', img: 'phim đang chiếu/godzilla.avif', age: 'T16', format: 'IMAX', genre: 'Hành động, khoa học viễn tưởng', duration: '125 phút', durationMin: 125, country: 'Nhật Bản', director: 'Takashi Yamazaki', cast: 'Ryunosuke Kamiki, Minami Hamabe', releaseDate: '06/11/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Siêu quái vật Godzilla trỗi dậy từ đáy biển sâu đẩy nước Nhật hậu chiến vào bờ vực tuyệt vọng chưa từng có trong lịch sử.', c1: '#0369a1', c2: '#082f49' },
            { id: 7, status: 'now_showing', category: 'hai', title: 'WILDWOOD: LỜI TIÊN TRI CỦA KHU RỪNG-T13', shortTitle: 'Wildwood', img: 'phim đang chiếu/wildwood.avif', age: 'T13', format: '2D', genre: 'Hoạt hình, hài, phiêu lưu', duration: '122 phút', durationMin: 122, country: 'Mỹ', director: 'Travis Knight', cast: 'Carey Mulligan, Peyton Elizabeth Lee', releaseDate: '04/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 13 tuổi trở lên (13+)', description: 'Hai người bạn nhỏ bước vào khu rừng cấm Wildwood để giải cứu cậu em trai bị bầy quạ bắt đi, khám phá bí mật cổ xưa.', c1: '#15803d', c2: '#052e16' },
            { id: 8, status: 'now_showing', category: 'hanhdong', title: 'TÚY ĐAO ĐỘC HÀNH-T18', shortTitle: 'Túy Đao Độc Hành', img: 'phim đang chiếu/tuydao.avif', age: 'T18', format: '2D', genre: 'Hành động, võ thuật', duration: '98 phút', durationMin: 98, country: 'Trung Quốc', director: 'Từ Hạo Phong', cast: 'Tạ Miêu, Dương Dung', releaseDate: '04/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 18 tuổi trở lên (18+)', description: 'Những màn đấu đao mãn nhãn trên giang hồ của lãng khách mang mối thù sâu nặng và bí kíp túy đao thất truyền.', c1: '#9a3412', c2: '#271006' },
            { id: 9, status: 'now_showing', category: 'hai', title: 'NGƯỜI TỰA MỘT VÌ SAO-T16', shortTitle: 'Người Tựa Một Vì Sao', img: 'phim đang chiếu/nguoituavisao.avif', age: 'T16', format: '2D', genre: 'Tâm lý, tình cảm', duration: '135 phút', durationMin: 135, country: 'Nhật Bản', director: 'Shunji Iwai', cast: 'Ryusei Yokohama, Suzu Hirose', releaseDate: '27/11/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Bản tình ca thanh xuân dịu dàng kéo dài hơn một thập kỷ giữa hai tâm hồn đồng điệu tại một thị trấn nhỏ ven biển.', c1: '#1d4ed8', c2: '#172554' },
            { id: 10, status: 'now_showing', category: 'hai', title: 'LOOK BACK: LIỆU TA CÓ DÁM NHÌN LẠI-T13', shortTitle: 'Look Back', img: 'phim đang chiếu/lookback.avif', age: 'T13', format: '2D', genre: 'Tâm lý, tình cảm', duration: '100 phút', durationMin: 100, country: 'Nhật Bản', director: 'Kiyotaka Oshiyama', cast: 'Yumi Kawai, Mizuki Yoshida', releaseDate: '04/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 13 tuổi trở lên (13+)', description: 'Tình bạn đẹp đẽ và đầy tiếc nuối của hai cô gái trẻ có chung niềm đam mê vẽ truyện tranh manga.', c1: '#0284c7', c2: '#0c4a6e' },
            { id: 11, status: 'now_showing', category: 'hanhdong', title: 'VỎ BỌC TÂN BINH-T16', shortTitle: 'Vỏ Bọc Tân Binh', img: 'phim đang chiếu/voboctanbinh.avif', age: 'T16', format: '2D', genre: 'Tâm lý, hành động', duration: '118 phút', durationMin: 118, country: 'Hàn Quốc', director: 'Kim Sung-hoon', cast: 'Hyun Bin, Yoo Hae-jin', releaseDate: '04/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Điệp viên kỳ cựu buộc phải đóng giả nhân viên thực tập văn phòng để triệt phá đường dây tài chính ngầm xuyên quốc gia.', c1: '#374151', c2: '#111827' },
            { id: 12, status: 'now_showing', category: 'hanhdong', title: 'ĐẤU TRƯỜNG SINH TỬ-T16', shortTitle: 'Đấu Trường Sinh Tử', img: 'phim đang chiếu/dautruongsinhtu.avif', age: 'T16', format: '2D', genre: 'Hành động, sinh tồn', duration: '134 phút', durationMin: 134, country: 'Mỹ', director: 'Francis Lawrence', cast: 'Rachel Zegler, Tom Blyth', releaseDate: '29/11/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Cuộc chiến sinh tử khốc liệt giữa các quận nhằm giành quyền sống sót và lật đổ chế độ độc tài tại Panem.', c1: '#a16207', c2: '#2e1c04' },
            { id: 13, status: 'now_showing', category: 'kinhdi', title: 'CON MẮT THỨ BA-T18', shortTitle: 'Con Mắt Thứ Ba', img: 'phim đang chiếu/conmatthuba.avif', age: 'T18', format: '2D', genre: 'Kinh dị, bí ẩn', duration: '104 phút', durationMin: 104, country: 'Thái Lan', director: 'Banjong Pisanthanakun', cast: 'Mario Maurer, Mai Davika', releaseDate: '01/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 18 tuổi trở lên (18+)', description: 'Sau ca phẫu thuật giác mạc, chàng họa sĩ liên tục nhìn thấy những linh hồn oan khuất tìm đến đòi công lý.', c1: '#581c87', c2: '#1a0629' },
            { id: 14, status: 'now_showing', category: 'kinhdi', title: 'ĐIỂM MÙ-T16', shortTitle: 'Điểm Mù', img: 'phim đang chiếu/diemmu.avif', age: 'T16', format: '2D', genre: 'Giật gân, hình sự', duration: '115 phút', durationMin: 115, country: 'Hàn Quốc', director: 'Lee Won-tae', cast: 'Ma Dong-seok, Son Suk-ku', releaseDate: '25/11/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 16 tuổi trở lên (16+)', description: 'Vụ tai nạn giao thông bí ẩn mở ra chuỗi âm mưu tinh vi che giấu bí mật chấn động của giới thượng lưu.', c1: '#1f2937', c2: '#030712' },
            { id: 15, status: 'now_showing', category: 'hanhdong', title: 'RAMAYANA: HUYỀN THOẠI CHIẾN BINH-T13', shortTitle: 'Ramayana', img: 'phim đang chiếu/ramayana.avif', age: 'T13', format: '3D', genre: 'Sử thi, hành động', duration: '142 phút', durationMin: 142, country: 'Ấn Độ', director: 'Nitesh Tiwari', cast: 'Ranbir Kapoor, Sai Pallavi', releaseDate: '03/12/2026', ageWarning: 'Phim được phổ biến đến người xem từ đủ 13 tuổi trở lên (13+)', description: 'Bản hùng ca sử thi tráng lệ với kỹ xảo hoành tráng tái hiện trận chiến giữa ánh sáng và bóng tối.', c1: '#c2410c', c2: '#431407' },

            // 8 PHIM SẮP CHIẾU
            { id: 16, status: 'coming_soon', category: 'hanhdong', title: 'AVENGERS: DOOMSDAY', shortTitle: 'Avengers: Doomsday', img: 'phim sắp chiếu/avenger.avif', age: 'T13', format: 'IMAX', genre: 'Hành động, siêu anh hùng', duration: '155 phút', durationMin: 155, country: 'Mỹ', director: 'Russo Brothers', cast: 'Robert Downey Jr., Pedro Pascal', releaseDate: '18/12/2026', ageWarning: 'Dự kiến phổ biến đến khán giả từ đủ 13 tuổi', description: 'Biệt đội siêu anh hùng tái hợp đối mặt với mối đe dọa đa vũ trụ lớn nhất mang tên Doctor Doom.', c1: '#15803d', c2: '#052e16' },
            { id: 17, status: 'coming_soon', category: 'hanhdong', title: 'DUNE: MESSIAH', shortTitle: 'Dune: Messiah', img: 'phim sắp chiếu/dune.avif', age: 'T16', format: 'IMAX', genre: 'Khoa học viễn tưởng', duration: '160 phút', durationMin: 160, country: 'Mỹ', director: 'Denis Villeneuve', cast: 'Timothée Chalamet, Zendaya', releaseDate: '25/12/2026', ageWarning: 'Dự kiến phổ biến đến khán giả từ đủ 16 tuổi', description: 'Chương tiếp theo đầy bi tráng trong đế chế sa mạc Arrakis dưới triều đại Paul Atreides.', c1: '#d97706', c2: '#451a03' },
            { id: 18, status: 'coming_soon', category: 'hai', title: 'SHREK 5', shortTitle: 'Shrek 5', img: 'phim sắp chiếu/shrek5.avif', age: 'P', format: '2D', genre: 'Hoạt hình, hài hước', duration: '102 phút', durationMin: 102, country: 'Mỹ', director: 'Walt Dohrn', cast: 'Mike Myers, Eddie Murphy', releaseDate: '01/01/2027', ageWarning: 'Phim dành cho mọi lứa tuổi', description: 'Gã chằn tinh xanh cùng chú Lừa lắm lời trở lại với chuyến phiêu lưu hài hước mới của cả gia đình.', c1: '#4d7c0f', c2: '#1a2e05' },
            { id: 19, status: 'coming_soon', category: 'hanhdong', title: 'CHIẾN BÁO RỪNG XANH', shortTitle: 'Chiến Báo', img: 'phim sắp chiếu/chienbao.avif', age: 'T16', format: '2D', genre: 'Hành động, phiêu lưu', duration: '124 phút', durationMin: 124, country: 'Mỹ', director: 'Antoine Fuqua', cast: 'Aaron Taylor-Johnson', releaseDate: '20/12/2026', ageWarning: 'Dự kiến T16', description: 'Cuộc rượt đuổi sinh tử trong rừng rậm Amazon giữa biệt đội tinh nhuệ và thế lực săn mồi bí ẩn.', c1: '#0f766e', c2: '#042f2e' },
            { id: 20, status: 'coming_soon', category: 'hai', title: 'GATO KHÔNG?', shortTitle: 'Gato Không?', img: 'phim sắp chiếu/gato.avif', age: 'T13', format: '2D', genre: 'Hài, tình cảm', duration: '108 phút', durationMin: 108, country: 'Việt Nam', director: 'Vũ Ngọc Đãng', cast: 'Lê Dương Bảo Lâm, Diệu Nhi', releaseDate: '24/12/2026', ageWarning: 'Dự kiến T13', description: 'Màn đấu trí dở khóc dở cười của hội bạn thân mùa lễ hội cuối năm.', c1: '#db2777', c2: '#500724' },
            { id: 21, status: 'coming_soon', category: 'kinhdi', title: 'HUYẾT THỐNG TỬ THẦN', shortTitle: 'Huyết Thống', img: 'phim sắp chiếu/huyetthongetthong.avif', age: 'T18', format: '2D', genre: 'Kinh dị', duration: '106 phút', durationMin: 106, country: 'Mỹ', director: 'James Wan', cast: 'Vera Farmiga, Patrick Wilson', releaseDate: '31/12/2026', ageWarning: 'Dự kiến T18', description: 'Lời nguyền gia tộc kéo dài hàng trăm năm bất ngờ thức tỉnh trong căn biệt thự cổ.', c1: '#991b1b', c2: '#2a0606' },
            { id: 22, status: 'coming_soon', category: 'hai', title: 'NGƯỜI MẸ', shortTitle: 'Người Mẹ', img: 'phim sắp chiếu/nguoime.avif', age: 'T13', format: '2D', genre: 'Tâm lý, gia đình', duration: '116 phút', durationMin: 116, country: 'Việt Nam', director: 'Trấn Thành', cast: 'NSND Hồng Vân, Uyển Ân', releaseDate: '15/01/2027', ageWarning: 'Dự kiến T13', description: 'Tình mẫu tử thiêng liêng vượt qua mọi rào cản thời gian và nghịch cảnh.', c1: '#7c2d12', c2: '#290f05' },
            { id: 23, status: 'coming_soon', category: 'hai', title: 'TRÊN CON ĐƯỜNG MỚI', shortTitle: 'Trên Con Đường Mới', img: 'phim sắp chiếu/trenconduongmoi.avif', age: 'P', format: '2D', genre: 'Tâm lý, âm nhạc', duration: '114 phút', durationMin: 114, country: 'Hàn Quốc', director: 'Lee Byeong-heon', cast: 'IU, Park Bo-gum', releaseDate: '22/01/2027', ageWarning: 'Phim dành cho mọi lứa tuổi', description: 'Hành trình theo đuổi ước mơ âm nhạc đầy cảm hứng của những người trẻ tuổi.', c1: '#0369a1', c2: '#0c2742' }
        ];

        function buildDefaultShowtimes() {
            const raw = [
                { id: 'ST001', movieId: 2, room: 8, date: '11-12-2026', startTime: '10:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST002', movieId: 2, room: 8, date: '11-12-2026', startTime: '13:30', format: '2D', status: 'Đang mở bán' },
                { id: 'ST003', movieId: 2, room: 8, date: '11-12-2026', startTime: '16:50', format: '2D', status: 'Đang mở bán' },
                { id: 'ST004', movieId: 2, room: 8, date: '11-12-2026', startTime: '19:40', format: '2D', status: 'Đang mở bán' },
                { id: 'ST005', movieId: 1, room: 5, date: '11-12-2026', startTime: '09:50', format: '2D', status: 'Đang mở bán' },
                { id: 'ST006', movieId: 1, room: 5, date: '11-12-2026', startTime: '13:45', format: '2D', status: 'Đang mở bán' },
                { id: 'ST007', movieId: 1, room: 5, date: '11-12-2026', startTime: '18:30', format: '2D', status: 'Đang mở bán' },
                { id: 'ST008', movieId: 3, room: 3, date: '11-12-2026', startTime: '10:50', format: '2D', status: 'Đang mở bán' },
                { id: 'ST009', movieId: 3, room: 3, date: '11-12-2026', startTime: '16:45', format: '2D', status: 'Đang mở bán' },
                { id: 'ST010', movieId: 4, room: 6, date: '11-12-2026', startTime: '19:30', format: '2D', status: 'Đang mở bán' },
                { id: 'ST011', movieId: 4, room: 6, date: '11-12-2026', startTime: '22:00', format: '2D', status: 'Sắp chiếu' },
                { id: 'ST012', movieId: 5, room: 2, date: '11-12-2026', startTime: '13:00', format: '3D', status: 'Đang mở bán' },
                { id: 'ST013', movieId: 6, room: 1, date: '11-12-2026', startTime: '15:00', format: 'IMAX', status: 'Đang mở bán' },
                { id: 'ST014', movieId: 6, room: 1, date: '11-12-2026', startTime: '20:40', format: 'IMAX', status: 'Đang mở bán' },
                { id: 'ST015', movieId: 7, room: 4, date: '11-12-2026', startTime: '14:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST016', movieId: 8, room: 7, date: '11-12-2026', startTime: '18:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST017', movieId: 9, room: 9, date: '11-12-2026', startTime: '16:30', format: '2D', status: 'Đang mở bán' },
                { id: 'ST018', movieId: 10, room: 10, date: '11-12-2026', startTime: '17:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST019', movieId: 11, room: 11, date: '11-12-2026', startTime: '20:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST020', movieId: 2, room: 8, date: '10-12-2026', startTime: '16:50', format: '2D', status: 'Đã chiếu' },
                { id: 'ST021', movieId: 1, room: 5, date: '12-12-2026', startTime: '14:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST022', movieId: 2, room: 8, date: '12-12-2026', startTime: '18:00', format: '2D', status: 'Đang mở bán' },
                { id: 'ST023', movieId: 6, room: 1, date: '13-12-2026', startTime: '19:00', format: 'IMAX', status: 'Sắp chiếu' }
            ];
            return raw.map(s => {
                const m = DEFAULT_MOVIES.find(x => x.id === s.movieId) || DEFAULT_MOVIES[0];
                return {
                    ...s,
                    endTime: calcEndTime(s.startTime, m.durationMin),
                    basePrice: calcDefaultBasePrice(s.date, s.startTime, s.format)
                };
            });
        }

        const DEFAULT_BOOKED_SEATS = ['C6', 'E10', 'F8', 'F7', 'G11', 'G10', 'G9', 'H10', 'H9', 'L12', 'L11', 'L8', 'L7'];
        const STORAGE_KEY = 'cinestar_v5_state';

        function getDefaultPersistentData() {
            return {
                movies: JSON.parse(JSON.stringify(DEFAULT_MOVIES)),
                showtimes: buildDefaultShowtimes(),
                // Đúng 3 tài khoản theo yêu cầu: Admin1, Nhân viên bán vé, Nana
                accounts: [
                    { id: 1, name: 'Admin1', username: 'admin1@cinestar.vn', password: 'admin123', phone: '0323851159', roleId: 'admin', active: true },
                    { id: 2, name: 'Nhân viên bán vé', username: 'nhanvien@cinestar.vn', password: 'staff123', phone: '0981633133', roleId: 'staff', active: true },
                    { id: 3, name: 'Nana', username: 'nana0602@gmail.com', password: '123456', phone: '0372817622', roleId: 'user', active: true }
                ],
                tickets: [
                    { id: 'CS-261211-8892', showtimeId: 'ST003', movieId: 2, movieTitle: 'BẮT CÁ BA TAY-T16', date: '11-12-2026', time: '16:50', room: 8, seats: ['F13', 'F12'], total: 150000, method: 'VietQR', channel: 'Online', customer: 'Nana', status: 'Đã thanh toán' },
                    { id: 'CS-261211-4410', showtimeId: 'ST006', movieId: 1, movieTitle: 'TRẠI GIAM HẠNH PHÚC-T16', date: '11-12-2026', time: '13:45', room: 5, seats: ['E8', 'E7', 'E6'], total: 225000, method: 'Momo', channel: 'Online', customer: 'Nguyễn Minh Hoàng', status: 'Đã Check-in' },
                    { id: 'CS-261211-3319', showtimeId: 'ST013', movieId: 6, movieTitle: 'GODZILLA TRỪ KHÔNG-T16', date: '11-12-2026', time: '15:00', room: 1, seats: ['L10', 'L9'], total: 320000, method: 'VNPAY', channel: 'Online', customer: 'Lê Hoàng Nam', status: 'Đã thanh toán' },
                    { id: 'CS-261210-1204', showtimeId: 'ST020', movieId: 2, movieTitle: 'BẮT CÁ BA TAY-T16', date: '10-12-2026', time: '16:50', room: 8, seats: ['B5', 'B4'], total: 140000, method: 'VietQR', channel: 'Tại quầy', customer: 'Phạm Thùy Linh', status: 'Đã Check-in' },
                    { id: 'CS-261210-9981', showtimeId: 'ST009', movieId: 3, movieTitle: 'NGÀY CON CÒN MẸ-T16', date: '10-12-2026', time: '16:45', room: 3, seats: ['G5', 'G4'], total: 150000, method: 'Momo', channel: 'Online', customer: 'Đỗ Quang Huy', status: 'Đã Check-in' },
                    { id: 'CS-261212-7721', showtimeId: 'ST021', movieId: 1, movieTitle: 'TRẠI GIAM HẠNH PHÚC-T16', date: '12-12-2026', time: '14:00', room: 5, seats: ['D10', 'D9', 'D8'], total: 255000, method: 'VNPAY', channel: 'Online', customer: 'Nana', status: 'Đã thanh toán' },
                    { id: 'CS-261212-6502', showtimeId: 'ST022', movieId: 2, movieTitle: 'BẮT CÁ BA TAY-T16', date: '12-12-2026', time: '18:00', room: 8, seats: ['L6', 'L5'], total: 400000, method: 'VietQR', channel: 'Tại quầy', customer: 'Vũ Anh Tuấn', status: 'Đã thanh toán' },
                    { id: 'CS-261213-5110', showtimeId: 'ST023', movieId: 6, movieTitle: 'GODZILLA TRỪ KHÔNG-T16', date: '13-12-2026', time: '19:00', room: 1, seats: ['A10', 'A9'], total: 180000, method: 'Momo', channel: 'Online', customer: 'Trần Khánh Vy', status: 'Đã thanh toán' }
                ],
                bookedSeatsByShowtime: { 'ST003': [...DEFAULT_BOOKED_SEATS] },
                maintenanceSeatsByRoom: { 8: ['A1', 'A2'] },
                customSeatTypesByRoom: {},
                currentSession: null,
            pendingOrderId: null
            };
        }

        function loadState() {
            try {
                const raw = localStorage.getItem(STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    return Object.assign(getDefaultPersistentData(), parsed);
                }
            } catch (e) {
                console.warn('Khởi tạo lại trạng thái mặc định:', e);
            }
            return getDefaultPersistentData();
        }

        const persisted = loadState();
        const state = {
            ...persisted,
            view: (persisted.currentSession && persisted.currentSession.roleId !== 'user') ? 'admin' : 'home',
            adminSubView: null,
            authTab: 'login',
            returnAfterLogin: null,
            userDropdownOpen: false,
            // Filters cho Quản lý lịch chiếu
            schedViewMode: 'table',
            schedFilterDate: '11-12-2026',
            schedFilterMovie: 'all',
            schedFilterRoom: 'all',
            schedFilterStatus: 'all',
            schedSearch: '',
            // Filters cho Thống kê báo cáo
            statsRange: 'all',
            statsMovie: 'all',
            statsRoom: 'all',
            // Filters khác của Admin
            adminAccSearch: '',
            adminAccRoleFilter: 'all',
            adminSelectedRoom: 8,
            adminSelectedShowtimeId: 'ST003',
            adminSeatTool: 'maintenance',
            adminTicketSearch: '',
            adminMovieSearch: '',
            posShowtimeId: 'ST003',
            posSeats: [],
            posDiscountType: 'percent',
            posDiscountValue: 0,
            posDiscountReason: '',
            posPaymentMethod: 'Tiền mặt',
            posCustomerName: '',
            posCustomerPhone: '',
            // Trạng thái phía Khách hàng
            heroIndex: 0,
            selectedCategory: 'all',
            selectedDate: '11-12-2026',
            selectedMovieId: 2,
            selectedShowtimeId: 'ST003',
            selectedShowtime: '16:50',
            showtimesVisibleInDetail: false,
            selectedSeats: [],
            paymentMethod: 'VietQR',
            paymentConfirmed: false,
            searchQuery: '',
            selectedTicketId: persisted.tickets[0]?.id || null
        };

        function saveState() {
            try {
                try {
                    const backupDate = new Date().toISOString().slice(0,10);
                    if (localStorage.getItem('CINESTAR_AUTO_BACKUP_DATE') !== backupDate) {
                        const snapshot = { movies:state.movies, showtimes:state.showtimes, accounts:state.accounts, tickets:state.tickets, bookedSeatsByShowtime:state.bookedSeatsByShowtime, maintenanceSeatsByRoom:state.maintenanceSeatsByRoom, customSeatTypesByRoom:state.customSeatTypesByRoom };
                        const backups = JSON.parse(localStorage.getItem('CINESTAR_BACKUPS') || '[]');
                        backups.unshift({ date:backupDate, data:snapshot });
                        localStorage.setItem('CINESTAR_BACKUPS', JSON.stringify(backups.slice(0,7)));
                        localStorage.setItem('CINESTAR_AUTO_BACKUP_DATE', backupDate);
                    }
                } catch (backupError) { console.warn('Không tạo được bản sao lưu tự động:', backupError); }
                localStorage.setItem(STORAGE_KEY, JSON.stringify({
                    movies: state.movies,
                    showtimes: state.showtimes,
                    accounts: state.accounts,
                    tickets: state.tickets,
                    bookedSeatsByShowtime: state.bookedSeatsByShowtime,
                    maintenanceSeatsByRoom: state.maintenanceSeatsByRoom,
                    customSeatTypesByRoom: state.customSeatTypesByRoom,
                    currentSession: state.currentSession,
                    pendingOrderId: state.pendingOrderId
                }));
            } catch (e) {
                console.warn('Không thể lưu localStorage:', e);
            }
        }

        function isLoggedIn() {
            if (!state.currentSession) return false;
            if (state.currentSession.tokenExpiresAt && state.currentSession.tokenExpiresAt <= Date.now()) {
                state.currentSession = null; saveState(); return false;
            }
            return true;
        }
        function isAdminSession() {
            return isLoggedIn() && (state.currentSession.roleId === 'admin' || state.currentSession.roleId === 'staff');
        }
        function isUserSession() {
            return isLoggedIn() && state.currentSession.roleId === 'user';
        }

        // ============================================================
        // 3. TIỆN ÍCH QUYỀN HẠN, GIÁ VÉ, TOAST, MODAL
        // ============================================================
        function getCurrentRole() {
            if (!state.currentSession) return null;
            return ROLE_META[state.currentSession.roleId] || ROLE_META.user;
        }

        function hasPermission(moduleKey, action = 'view') {
            if (!isAdminSession()) return false;
            const roleId = state.currentSession.roleId;
            if (roleId === 'admin') {
                return ['accounts', 'movies', 'schedule', 'rooms', 'tickets', 'stats'].includes(moduleKey);
            }
            if (roleId === 'staff') {
                // Nhân viên bán vé chỉ được đặt/bán vé và xem thông tin vé.
                if (moduleKey === 'sales') return ['view', 'create'].includes(action);
                if (moduleKey === 'tickets') return action === 'view';
                return false;
            }
            return false;
        }

        function formatVND(n) {
            return Number(n || 0).toLocaleString('vi-VN') + 'đ';
        }

        function getSeatTypeAndPrice(seatCode, dateStr = state.selectedDate, timeStr = state.selectedShowtime, roomNum = 8) {
            const custom = state.customSeatTypesByRoom[roomNum]?.[seatCode];
            const row = seatCode.charAt(0);
            const hour = parseInt((timeStr || '16:50').split(':')[0], 10);
            const wk = isWeekendDate(dateStr);
            const slot = hour < 12 ? 'morning' : hour >= 18 ? 'evening' : 'mid';
            const tbl = {
                weekday: { morning: { normal: 55000, vip: 65000, sweetbox: 140000 }, mid: { normal: 70000, vip: 75000, sweetbox: 160000 }, evening: { normal: 80000, vip: 85000, sweetbox: 180000 } },
                weekend: { morning: { normal: 70000, vip: 80000, sweetbox: 170000 }, mid: { normal: 80000, vip: 85000, sweetbox: 180000 }, evening: { normal: 90000, vip: 95000, sweetbox: 200000 } }
            };
            const p = tbl[wk ? 'weekend' : 'weekday'][slot];
            const typeKey = custom || (row === 'L' ? 'sweetbox' : ['D','E','F','G','H','I','J'].includes(row) ? 'vip' : 'normal');
            if (typeKey === 'sweetbox') return { key: 'sweetbox', type: 'Sweetbox', price: p.sweetbox };
            if (typeKey === 'vip') return { key: 'vip', type: 'Ghế VIP', price: p.vip };
            return { key: 'normal', type: 'Ghế thường', price: p.normal };
        }

        function getBookedSeatsForShowtime(stId, excludeOrderId = null) {
            if (!state.bookedSeatsByShowtime[stId]) {
                state.bookedSeatsByShowtime[stId] = stId === 'ST003' ? [...DEFAULT_BOOKED_SEATS] : [];
            }
            const booked = [...new Set([...state.bookedSeatsByShowtime[stId], ...(CINESTAR_REMOTE_BOOKED[stId] || [])])];
            const now = Date.now();
            state.tickets.forEach(order => {
                if (order.showtimeId !== stId || order.id === excludeOrderId || order.status === 'Đã hủy') return;
                // Đơn chờ thanh toán giữ ghế trong 5 phút; đơn đã thanh toán/check-in chiếm ghế đến suất chiếu.
                if (order.status === 'Chờ thanh toán' && order.expiresAt && order.expiresAt <= now) {
                    order.status = 'Đã hủy';
                    order.paymentStatus = 'Hết thời gian thanh toán';
                    order.cancelReason = 'Hết thời gian giữ ghế';
                    return;
                }
                if (order.status === 'Chờ thanh toán' || order.status === 'Đã thanh toán' || order.status === 'Đã Check-in') {
                    (order.seats || []).forEach(code => { if (!booked.includes(code)) booked.push(code); });
                }
            });
            return booked;
        }

        function cancelPendingOrder() {
            const order = state.tickets.find(t => t.id === state.pendingOrderId && t.status === 'Chờ thanh toán');
            if (order) {
                CINESTAR_API.request(`/reservations/${encodeURIComponent(order.id)}/cancel`, { method: 'POST', body: '{}' }).catch(err => console.warn('Không hủy được giữ ghế trên máy chủ:', err));
                order.status = 'Đã hủy';
                order.paymentStatus = 'Khách hàng hủy giao dịch';
            }
            state.pendingOrderId = null;
            saveState();
        }

        function showToast(msg, type = 'success') {
            const c = document.getElementById('toast-container');
            if (!c) return;
            const el = document.createElement('div');
            const bg = type === 'error' ? 'bg-[#E01616]' : type === 'info' ? 'bg-[#2B8CE6]' : 'bg-emerald-600';
            el.className = `${bg} text-white px-4 py-3 rounded-xl shadow-xl text-sm font-medium flex items-center gap-2 pointer-events-auto fade-in border border-white/15`;
            el.innerHTML = `<span>${type === 'error' ? '⚠️' : type === 'info' ? 'ℹ️' : '✅'}</span><span>${msg}</span>`;
            c.appendChild(el);
            setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.3s'; setTimeout(() => el.remove(), 300); }, 3200);
        }

        function openModal(html) {
            const ov = document.getElementById('modal-overlay');
            document.getElementById('modal-content').innerHTML = html;
            ov.classList.remove('hidden'); ov.classList.add('flex');
        }

        function closeModal() {
            if (qrCountdownInterval) { clearInterval(qrCountdownInterval); qrCountdownInterval = null; }
            const ov = document.getElementById('modal-overlay');
            ov.classList.add('hidden'); ov.classList.remove('flex');
        }

        document.getElementById('modal-overlay').addEventListener('click', e => {
            if (e.target.id === 'modal-overlay') closeModal();
        });

        function renderLogoImg(cls = 'h-12 w-auto') {
            return `<img src="${getAssetSrc('Logo/LogoCS.png')}" alt="CineStar" class="${cls} object-contain select-none" onerror="applyImgFallback(this, 'logo')">`;
        }
        function renderPosterImg(movie, cls = 'w-full aspect-[2/3] object-cover rounded-xl') {
            const safeShort = (movie.shortTitle || '').replace(/'/g, '');
            return `<img src="${getAssetSrc(movie.img)}" alt="${movie.title}" class="${cls}" onerror="applyImgFallback(this, 'poster', '${safeShort}', '${movie.releaseDate}', '${movie.c1}', '${movie.c2}', '${movie.age}')">`;
        }

        function renderFooterAssets() {
            const logoBox = document.getElementById('footer-logo-container');
            if (logoBox) logoBox.innerHTML = renderLogoImg('h-16 w-auto');
            const socials = [
                { id: 'fb', name: 'Facebook', file: 'Logo/fb.svg' },
                { id: 'ig', name: 'Instagram', file: 'Logo/ig.svg' },
                { id: 'yt', name: 'Youtube', file: 'Logo/yt.svg' }
            ];
            const socialBox = document.getElementById('footer-social-container');
            if (socialBox) {
                socialBox.innerHTML = socials.map(s => `
                    <a href="javascript:void(0)" onclick="showToast('Đang mở kênh ${s.name} CineStar', 'info')" class="flex items-center gap-3 hover:text-white transition">
                        <img src="${getAssetSrc(s.file)}" alt="${s.name}" class="w-7 h-7 rounded-full bg-white p-0.5 object-contain" onerror="applyImgFallback(this, '${s.id}')">
                        <span>${s.name}</span>
                    </a>
                `).join('');
            }
        }

        // ============================================================
        // 4. ĐIỀU HƯỚNG, ROUTE GUARD & HEADER
        // ============================================================
        function navigate(view, params = {}) {
            // ROUTE GUARD NGHIÊM NGẶT: Chặn tuyệt đối Guest hoặc User vào khu vực Admin
            if (view === 'admin' && !isAdminSession()) {
                showToast('Truy cập bị từ chối! Tài khoản khách hàng không có quyền vào khu vực Quản trị. Vui lòng đăng xuất và đăng nhập bằng tài khoản Admin hoặc Nhân viên bán vé.', 'error');
                if (window.location.hash.startsWith('#admin')) {
                    history.replaceState(null, '', '#home');
                }
                state.view = 'home';
                state.adminSubView = null;
                renderHeader();
                renderApp();
                return;
            }

            // Chỉ khách hàng đã đăng nhập mới được chọn ghế, tạo đơn và thanh toán.
            if ((view === 'seats' || view === 'payment') && !isUserSession()) {
                state.returnAfterLogin = view;
                state.view = 'login';
                state.authTab = 'login';
                showToast('Vui lòng đăng nhập tài khoản Khách hàng để tiếp tục đặt vé!', 'info');
                renderHeader();
                renderApp();
                return;
            }

            // Chặn Guest vào Thông tin cá nhân / Vé của tôi
            if ((view === 'profile' || view === 'tickets') && !isUserSession()) {
                showToast('Vui lòng đăng nhập tài khoản Khách hàng để xem mục này!', 'info');
                state.view = 'login';
                renderHeader();
                renderApp();
                return;
            }

            if (view === 'admin' && params.adminSubView && !hasPermission(params.adminSubView, 'view')) {
                showToast('Chức năng này đã bị khóa đối với Nhân viên bán vé!', 'error');
                params = { ...params, adminSubView: null };
            }
            state.view = view;
            state.userDropdownOpen = false;
            if (params.adminSubView !== undefined) state.adminSubView = params.adminSubView;
            if (params.movieId !== undefined) state.selectedMovieId = params.movieId;
            if (params.date !== undefined) state.selectedDate = params.date;
            if (params.showtime !== undefined) state.selectedShowtime = params.showtime;
            if (params.showtimeId !== undefined) state.selectedShowtimeId = params.showtimeId;
            if (params.showtimesVisible !== undefined) state.showtimesVisibleInDetail = params.showtimesVisible;

            const newHash = view === 'admin' ? (state.adminSubView ? `#admin/${state.adminSubView}` : '#admin') : `#${view}`;
            if (window.location.hash !== newHash) {
                history.replaceState(null, '', newHash);
            }

            renderHeader();
            renderApp();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        function handleHashGuard() {
            const h = (window.location.hash || '').replace(/^#/, '');
            if (h === 'admin' || h.startsWith('admin/')) {
                const sub = h.includes('/') ? h.split('/')[1] : null;
                navigate('admin', { adminSubView: sub });
            }
        }
        window.addEventListener('hashchange', handleHashGuard);

        function logoutSession() {
            const prevName = state.currentSession ? state.currentSession.name : '';
            const wasAdmin = isAdminSession();
            state.currentSession = null;
            state.adminSubView = null;
            state.userDropdownOpen = false;
            saveState();
            showToast(`Đã đăng xuất tài khoản ${prevName}.`, 'info');
            navigate(wasAdmin ? 'login' : 'home');
        }

        function renderHeader() {
            const header = document.getElementById('main-header');
            const isOverlay = (state.view === 'detail' || state.view === 'seats');
            header.className = `sticky top-0 z-50 w-full transition-all border-b border-white/10 shadow-md ${isOverlay ? 'bg-[#7c7270]/85 backdrop-blur-md' : 'bg-[#7c7270]'}`;

            // HEADER RIÊNG CHO CỔNG QUẢN TRỊ ADMIN
            if (state.view === 'admin' && isAdminSession()) {
                const curRole = getCurrentRole();
                header.innerHTML = `
                    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-[68px] py-2 flex items-center justify-between gap-3">
                        <div class="cursor-pointer" onclick="navigate('admin', { adminSubView: null })">
                            ${renderLogoImg('h-11 sm:h-12 w-auto')}
                        </div>

                        <div class="relative">
                            <button onclick="state.userDropdownOpen=!state.userDropdownOpen; renderHeader();"
                                class="flex items-center gap-2 bg-white text-gray-800 px-3.5 py-1.5 rounded-full shadow font-semibold text-sm hover:bg-gray-100 transition">
                                <svg class="w-4 h-4 text-gray-700" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"></path></svg>
                                <span>${state.currentSession.name}</span>
                                <span class="hidden sm:inline text-[11px] font-bold px-2 py-0.5 rounded-full text-white" style="background:${curRole ? curRole.color : '#333'}">${curRole ? curRole.name : 'Admin'}</span>
                                <span class="text-xs text-gray-500">▾</span>
                            </button>
                            ${state.userDropdownOpen ? `
                                <div class="absolute right-0 mt-2 w-60 bg-white rounded-xl shadow-2xl border border-gray-200 py-2 text-gray-800 z-50 fade-in">
                                    <div class="px-4 py-2 border-b border-gray-100">
                                        <div class="text-xs font-bold text-gray-900">${state.currentSession.name}</div>
                                        <div class="text-[11px] text-gray-500 truncate">${state.currentSession.username}</div>
                                        <div class="mt-1 inline-block text-[10px] font-bold px-2 py-0.5 rounded-full text-white" style="background:${curRole ? curRole.color : '#333'}">Vai trò: ${curRole ? curRole.name : ''}</div>
                                    </div>
                                    <button onclick="logoutSession()" class="w-full text-left px-4 py-2.5 text-sm text-[#e61919] font-bold hover:bg-red-50 transition">Đăng xuất</button>
                                </div>
                            ` : ''}
                        </div>
                    </div>
                `;
                return;
            }

            // HEADER KHÁCH HÀNG (TUYỆT ĐỐI KHÔNG CÓ LỐI VÀO ADMIN)
            const navItems = [
                { id: 'home', label: 'Trang chủ' },
                { id: 'schedule', label: 'Lịch chiếu' },
                { id: 'prices', label: 'Giá vé' },
                { id: 'promotions', label: 'Khuyến mãi' }
            ];
            header.innerHTML = `
                <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-[68px] flex items-center justify-between gap-3">
                    <div class="cursor-pointer shrink-0" onclick="navigate('home')">${renderLogoImg('h-11 sm:h-12 w-auto')}</div>

                    <nav class="hidden md:flex items-center gap-7 text-sm font-medium">
                        ${navItems.map(item => `
                            <button onclick="navigate('${item.id}')" class="${state.view === item.id ? 'text-[#ffd166] font-bold' : 'text-white hover:text-[#CFE2F3]'} transition">${item.label}</button>
                        `).join('')}
                    </nav>

                    <div class="flex items-center gap-2.5">
                        <div class="relative hidden sm:block">
                            <input type="text" value="${state.searchQuery}" oninput="handleSearch(this.value)" placeholder="Nhập từ khóa"
                                class="w-36 lg:w-48 bg-white text-gray-800 placeholder-gray-500 text-sm rounded-full pl-3.5 pr-8 py-1.5 focus:outline-none">
                            <svg class="w-4 h-4 text-gray-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.35-4.35"/></svg>
                            <div id="search-results-dropdown" class="${state.searchQuery.trim() ? 'block' : 'hidden'} absolute right-0 mt-2 w-72 bg-[#382c29] border border-white/15 rounded-xl shadow-2xl overflow-hidden z-50">
                                ${renderSearchResults(state.searchQuery)}
                            </div>
                        </div>

                        ${isUserSession() ? `
                            <div class="relative">
                                <button onclick="state.userDropdownOpen=!state.userDropdownOpen; renderHeader();"
                                    class="flex items-center gap-2 bg-white text-gray-800 px-3.5 py-1.5 rounded-full shadow font-semibold text-sm hover:bg-gray-100 transition">
                                    <svg class="w-4 h-4 text-gray-700" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"></path></svg>
                                    <span class="max-w-[90px] truncate">${state.currentSession.name}</span>
                                    <span class="text-xs text-gray-500">▾</span>
                                </button>
                                ${state.userDropdownOpen ? `
                                    <div class="absolute right-0 mt-2 w-52 bg-white rounded-xl shadow-2xl border border-gray-200 py-1.5 text-gray-800 z-50 fade-in">
                                        <button onclick="navigate('profile')" class="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-100">Thông tin cá nhân</button>
                                        <button onclick="navigate('tickets')" class="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-100">Lịch sử đặt vé</button>
                                        <div class="my-1 border-t border-gray-200"></div>
                                        <button onclick="logoutSession()" class="w-full text-left px-4 py-2.5 text-sm text-[#e61919] font-bold hover:bg-red-50">Đăng xuất</button>
                                    </div>
                                ` : ''}
                            </div>
                        ` : `
                            <button onclick="navigate('login')" class="bg-[#e61919] hover:bg-red-700 text-white text-sm font-bold px-4 py-1.5 rounded-full shadow transition">
                                Đăng nhập
                            </button>
                        `}
                    </div>
                </div>
            `;
        }

        // ============================================================
        // 5. ADMIN PORTAL (DASHBOARD 5 THẺ CHUẨN FIGMA + 5 PHÂN HỆ)
        // ============================================================
        function renderAdminView() {
            const cards = [
                { id: 'accounts', title: 'QUẢN LÝ TÀI KHOẢN', count: `${state.accounts.length} tài khoản` },
                { id: 'movies', title: 'QUẢN LÝ THÔNG TIN PHIM', count: `${state.movies.length} phim` },
                { id: 'sales', title: 'BÁN VÉ TẠI QUẦY', count: 'Chọn ghế • Giảm giá • In vé' },
                { id: 'schedule', title: 'QUẢN LÝ LỊCH CHIẾU', count: `${state.showtimes.length} suất chiếu` },
                { id: 'rooms', title: 'QUẢN LÝ SƠ ĐỒ PHÒNG CHIẾU', count: `${ROOM_LIST.length} phòng chiếu` },
                { id: 'tickets', title: 'QUẢN LÝ THÔNG TIN VÉ ĐÃ BÁN', count: `${state.tickets.length} vé` },
                { id: 'stats', title: 'THỐNG KÊ BÁO CÁO', count: 'Biểu đồ & KPI' }
            ];

            if (!state.adminSubView) {
                return `
                    <div class="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 fade-in">
                        ${state.currentSession.roleId === 'admin' ? `
                        <div class="flex flex-wrap justify-end gap-2 mb-5">
                            <button onclick="downloadDataBackup()" class="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold">⬇ Sao lưu dữ liệu (JSON)</button>
                            <label class="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer">↥ Khôi phục dữ liệu<input type="file" accept="application/json,.json" class="hidden" onchange="restoreDataBackup(event)"></label>
                        </div>` : ''}
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-7 sm:gap-10">
                            ${cards.map(c => {
                                const permitted = hasPermission(c.id, 'view');
                                return `
                                    <button onclick="openAdminModule('${c.id}')"
                                        class="relative text-left p-7 rounded-[28px] h-44 sm:h-48 flex flex-col justify-between shadow-xl transition transform ${permitted ? 'bg-[#8db0cc] hover:bg-[#9ec0da] hover:-translate-y-1 cursor-pointer' : 'bg-[#8db0cc]/35 opacity-65 cursor-not-allowed'}">
                                        <div class="flex items-start justify-between gap-2">
                                            <span class="font-black text-lg sm:text-xl text-white uppercase leading-snug tracking-wide">${c.title}</span>
                                            ${!permitted ? '<span class="text-xl shrink-0" title="Chỉ dành cho Admin">🔒</span>' : ''}
                                        </div>
                                        <div class="flex items-center justify-between">
                                            <span class="text-xs font-bold px-3 py-1 rounded-full ${permitted ? 'bg-[#2c221e]/25 text-white' : 'bg-black/35 text-amber-200'}">
                                                ${permitted ? c.count : 'Chỉ dành cho Admin'}
                                            </span>
                                        </div>
                                    </button>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            }

            const subNav = `
                <div class="flex flex-wrap items-center gap-2 mb-6 no-print">
                    <button onclick="navigate('admin', { adminSubView: null })"
                        class="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition">
                        ← Bảng điều khiển
                    </button>
                    <div class="h-5 w-px bg-white/15 mx-1 hidden sm:block"></div>
                    ${cards.map(c => {
                        const permitted = hasPermission(c.id, 'view');
                        const active = state.adminSubView === c.id;
                        return `
                            <button onclick="openAdminModule('${c.id}')"
                                class="px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${active ? 'bg-[#8db0cc] text-[#1A2B49] shadow' : permitted ? 'bg-white/5 hover:bg-white/15 text-gray-200' : 'bg-white/5 text-gray-500 cursor-not-allowed'}">
                                ${!permitted ? '🔒' : ''} ${c.title}
                            </button>
                        `;
                    }).join('')}
                </div>
            `;

            let body = '';
            if (state.adminSubView === 'schedule') body = renderAdminSchedule();
            else if (state.adminSubView === 'stats') body = renderAdminStats();
            else if (state.adminSubView === 'accounts') body = renderAdminAccounts();
            else if (state.adminSubView === 'movies') body = renderAdminMovies();
            else if (state.adminSubView === 'sales') body = renderCounterSales();
            else if (state.adminSubView === 'rooms') body = renderAdminRooms();
            else if (state.adminSubView === 'tickets') body = renderAdminTickets();

            return `<div class="max-w-7xl mx-auto px-4 sm:px-6 py-7 fade-in">${subNav}${body}</div>`;
        }

        function openAdminModule(modId) {
            if (!hasPermission(modId, 'view')) {
                showToast('Chức năng này chỉ dành cho tài khoản Admin!', 'error');
                return;
            }
            navigate('admin', { adminSubView: modId });
        }

        // ============================================================
        // 5A. QUẢN LÝ LỊCH CHIẾU (TABLE + TIMELINE + CONFLICT DETECTION)
        // ============================================================
        function getFilteredShowtimes() {
            const q = state.schedSearch.trim().toLowerCase();
            return state.showtimes.filter(s => {
                if (state.schedFilterDate !== 'all' && s.date !== state.schedFilterDate) return false;
                if (state.schedFilterMovie !== 'all' && String(s.movieId) !== String(state.schedFilterMovie)) return false;
                if (state.schedFilterRoom !== 'all' && String(s.room) !== String(state.schedFilterRoom)) return false;
                if (state.schedFilterStatus !== 'all' && s.status !== state.schedFilterStatus) return false;
                if (q) {
                    const m = state.movies.find(x => x.id === s.movieId);
                    if (!s.id.toLowerCase().includes(q) && !(m && m.title.toLowerCase().includes(q))) return false;
                }
                return true;
            }).sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
        }

        function renderAdminSchedule() {
            const list = getFilteredShowtimes();
            const canCreate = hasPermission('schedule', 'create');
            const canEdit = hasPermission('schedule', 'edit');
            const canDelete = hasPermission('schedule', 'delete');

            return `
                <div class="bg-[#3b302c] rounded-2xl p-5 sm:p-6 border border-white/10 shadow-2xl space-y-5">
                    <div class="flex flex-wrap items-center justify-between gap-4">
                        <div>
                            <h1 class="text-xl sm:text-2xl font-extrabold">Quản lý lịch chiếu</h1>
                            <p class="text-xs text-gray-300 mt-0.5">Đồng bộ trực tiếp với trang Khách hàng • Tự động kiểm tra trùng phòng chiếu</p>
                        </div>
                        <div class="flex flex-wrap items-center gap-2.5">
                            <div class="bg-[#2c221e] p-1 rounded-xl inline-flex text-xs font-bold border border-white/10">
                                <button onclick="state.schedViewMode='table'; renderApp();" class="px-3 py-1.5 rounded-lg transition ${state.schedViewMode==='table' ? 'bg-[#8db0cc] text-[#1A2B49]' : 'text-gray-300 hover:text-white'}">📋 Dạng Bảng</button>
                                <button onclick="state.schedViewMode='timeline'; renderApp();" class="px-3 py-1.5 rounded-lg transition ${state.schedViewMode==='timeline' ? 'bg-[#8db0cc] text-[#1A2B49]' : 'text-gray-300 hover:text-white'}">📊 Timeline phòng chiếu</button>
                            </div>
                            <button onclick="${canCreate ? 'openShowtimeModal()' : `showToast('Bạn không có quyền thêm suất chiếu!','error')`}"
                                class="px-4 py-2 rounded-xl text-xs sm:text-sm font-bold shadow transition ${canCreate ? 'bg-[#E01616] hover:bg-red-700 text-white' : 'bg-gray-600 text-gray-300 cursor-not-allowed'}">
                                + Thêm suất chiếu
                            </button>
                        </div>
                    </div>

                    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 bg-[#2c221e]/70 p-3.5 rounded-xl border border-white/10 text-xs">
                        <select onchange="state.schedFilterDate=this.value; renderApp();" class="bg-[#3b302c] text-white border border-white/15 rounded-lg px-3 py-2">
                            <option value="all" ${state.schedFilterDate==='all'?'selected':''}>Tất cả ngày</option>
                            ${AVAILABLE_DATES.map(d => `<option value="${d}" ${state.schedFilterDate===d?'selected':''}>Ngày ${d}</option>`).join('')}
                        </select>
                        <select onchange="state.schedFilterMovie=this.value; renderApp();" class="bg-[#3b302c] text-white border border-white/15 rounded-lg px-3 py-2">
                            <option value="all">Tất cả phim</option>
                            ${state.movies.map(m => `<option value="${m.id}" ${String(state.schedFilterMovie)===String(m.id)?'selected':''}>${m.shortTitle}</option>`).join('')}
                        </select>
                        <select onchange="state.schedFilterRoom=this.value; renderApp();" class="bg-[#3b302c] text-white border border-white/15 rounded-lg px-3 py-2">
                            <option value="all">Tất cả phòng</option>
                            ${ROOM_LIST.map(r => `<option value="${r}" ${String(state.schedFilterRoom)===String(r)?'selected':''}>Phòng ${r}</option>`).join('')}
                        </select>
                        <select onchange="state.schedFilterStatus=this.value; renderApp();" class="bg-[#3b302c] text-white border border-white/15 rounded-lg px-3 py-2">
                            <option value="all">Tất cả trạng thái</option>
                            ${['Đang mở bán','Sắp chiếu','Đã chiếu','Đã hủy'].map(st => `<option value="${st}" ${state.schedFilterStatus===st?'selected':''}>${st}</option>`).join('')}
                        </select>
                        <input type="text" value="${state.schedSearch}" oninput="state.schedSearch=this.value; renderApp();" placeholder="Tìm mã suất, tên phim..."
                            class="bg-[#3b302c] text-white placeholder-gray-400 border border-white/15 rounded-lg px-3 py-2 col-span-2 sm:col-span-1">
                    </div>

                    ${state.schedViewMode === 'table' ? renderScheduleTable(list, canCreate, canEdit, canDelete) : renderScheduleTimeline(list, canEdit)}
                </div>
            `;
        }

        function renderScheduleTable(list, canCreate, canEdit, canDelete) {
            if (!list.length) return `<div class="text-center py-12 text-gray-400 text-sm">Không tìm thấy suất chiếu nào phù hợp với bộ lọc.</div>`;
            return `
                <div class="overflow-x-auto">
                    <table class="w-full text-xs sm:text-sm text-left min-w-[920px]">
                        <thead>
                            <tr class="border-b border-white/15 text-gray-300 uppercase text-[11px]">
                                <th class="pb-3">Mã suất</th>
                                <th class="pb-3">Tên phim</th>
                                <th class="pb-3">Định dạng</th>
                                <th class="pb-3">Phòng</th>
                                <th class="pb-3">Ngày &amp; Giờ chiếu</th>
                                <th class="pb-3">Giá cơ bản</th>
                                <th class="pb-3">Ghế đã đặt</th>
                                <th class="pb-3">Trạng thái</th>
                                <th class="pb-3 text-right">Thao tác</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-white/10">
                            ${list.map(s => {
                                const m = state.movies.find(x => x.id === s.movieId) || state.movies[0];
                                const booked = getBookedSeatsForShowtime(s.id).length;
                                const pct = Math.min(100, Math.round((booked / TOTAL_SEATS_PER_ROOM) * 100));
                                const stColor = s.status === 'Đang mở bán' ? 'bg-emerald-600/30 text-emerald-300 border-emerald-500/40' :
                                                s.status === 'Sắp chiếu' ? 'bg-blue-600/30 text-blue-300 border-blue-500/40' :
                                                s.status === 'Đã hủy' ? 'bg-red-600/30 text-red-300 border-red-500/40' : 'bg-gray-600/40 text-gray-300 border-gray-500/40';
                                return `
                                    <tr class="hover:bg-white/5 transition">
                                        <td class="py-3 font-mono font-bold text-[#8db0cc]">${s.id}</td>
                                        <td class="py-3 font-bold max-w-[200px] truncate" title="${m.title}">${m.title}</td>
                                        <td class="py-3"><span class="px-2 py-0.5 rounded bg-white/10 font-bold text-[11px]">${s.format}</span></td>
                                        <td class="py-3">Phòng ${s.room}</td>
                                        <td class="py-3">
                                            <div class="font-bold text-amber-300">${s.startTime} – ${s.endTime}</div>
                                            <div class="text-[11px] text-gray-400">${s.date}</div>
                                        </td>
                                        <td class="py-3 font-semibold">${formatVND(s.basePrice)}</td>
                                        <td class="py-3 w-36">
                                            <div class="flex justify-between text-[11px] mb-1"><span>${booked}/${TOTAL_SEATS_PER_ROOM}</span><span>${pct}%</span></div>
                                            <div class="w-full h-1.5 bg-white/10 rounded-full overflow-hidden"><div class="h-full bg-[#2B8CE6]" style="width:${pct}%"></div></div>
                                        </td>
                                        <td class="py-3"><span class="px-2.5 py-1 rounded-full text-[11px] font-bold border ${stColor}">${s.status}</span></td>
                                        <td class="py-3 text-right space-x-1 whitespace-nowrap">
                                            <button onclick="${canEdit ? `openShowtimeModal('${s.id}')` : `showToast('Không có quyền sửa!','error')`}" class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs ${!canEdit?'opacity-40':''}">Sửa</button>
                                            <button onclick="${canCreate ? `duplicateShowtime('${s.id}')` : `showToast('Không có quyền nhân bản!','error')`}" class="px-2.5 py-1 rounded-lg bg-[#2B8CE6]/30 hover:bg-[#2B8CE6]/50 text-xs ${!canCreate?'opacity-40':''}">Nhân bản</button>
                                            <button onclick="${canDelete ? `deleteShowtime('${s.id}')` : `showToast('Chỉ tài khoản Admin mới được xóa suất chiếu!','error')`}" class="px-2.5 py-1 rounded-lg bg-[#E01616]/40 hover:bg-[#E01616] text-xs ${!canDelete?'opacity-40':''}">Xóa</button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        }

        function renderScheduleTimeline(list, canEdit) {
            const targetDate = state.schedFilterDate === 'all' ? '11-12-2026' : state.schedFilterDate;
            const dayList = list.filter(s => s.date === targetDate && s.status !== 'Đã hủy');
            const hours = Array.from({ length: 17 }, (_, i) => i + 8);
            const colors = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626'];

            return `
                <div class="space-y-3">
                    <div class="text-xs text-amber-300 font-semibold">Đang hiển thị Timeline phòng chiếu ngày: <strong>${targetDate}</strong> (Nhấp vào khối suất chiếu để chỉnh sửa)</div>
                    <div class="overflow-x-auto pb-2">
                        <div class="min-w-[960px] bg-[#2c221e] rounded-xl border border-white/10 p-3">
                            <div class="flex border-b border-white/15 pb-2 mb-2">
                                <div class="w-24 shrink-0 text-xs font-bold text-gray-400">Phòng / Giờ</div>
                                <div class="flex-1 flex justify-between text-[11px] text-gray-400">
                                    ${hours.map(h => `<span>${String(h).padStart(2,'0')}:00</span>`).join('')}
                                </div>
                            </div>
                            <div class="space-y-2">
                                ${ROOM_LIST.map(room => {
                                    const roomShows = dayList.filter(s => s.room === room);
                                    return `
                                        <div class="flex items-center h-11">
                                            <div class="w-24 shrink-0 text-xs font-bold text-gray-200">Phòng ${room}</div>
                                            <div class="flex-1 h-full bg-white/5 rounded-lg relative overflow-hidden border border-white/5">
                                                ${roomShows.map(s => {
                                                    const m = state.movies.find(x => x.id === s.movieId) || state.movies[0];
                                                    const startM = Math.max(480, timeToMinutes(s.startTime));
                                                    const endM = Math.min(1440, timeToMinutes(s.endTime));
                                                    const leftPct = ((startM - 480) / 960) * 100;
                                                    const widthPct = Math.max(4, ((endM - startM) / 960) * 100);
                                                    const bg = colors[s.movieId % colors.length];
                                                    return `
                                                        <button onclick="${canEdit ? `openShowtimeModal('${s.id}')` : `showToast('Không có quyền sửa!','error')`}"
                                                            title="${m.title} (${s.startTime} - ${s.endTime})"
                                                            style="left:${leftPct}%; width:${widthPct}%; background:${bg};"
                                                            class="absolute top-1 bottom-1 rounded-md px-2 text-left overflow-hidden shadow border border-white/25 hover:brightness-110 transition">
                                                            <div class="text-[10px] font-extrabold text-white truncate">${m.shortTitle}</div>
                                                            <div class="text-[9px] text-white/90">${s.startTime}-${s.endTime}</div>
                                                        </button>
                                                    `;
                                                }).join('')}
                                            </div>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }

        function openShowtimeModal(editId = null) {
            const editing = editId ? state.showtimes.find(s => s.id === editId) : null;
            const defMovieId = editing ? editing.movieId : 2;
            const defDate = editing ? editing.date : (state.schedFilterDate === 'all' ? '11-12-2026' : state.schedFilterDate);
            const defStart = editing ? editing.startTime : '14:00';
            const defRoom = editing ? editing.room : 8;
            const defFmt = editing ? editing.format : '2D';
            const defStatus = editing ? editing.status : 'Đang mở bán';

            openModal(`
                <div class="p-6">
                    <div class="flex items-center justify-between mb-4">
                        <h3 class="text-lg font-extrabold">${editing ? `Chỉnh sửa suất chiếu ${editing.id}` : 'Thêm suất chiếu mới'}</h3>
                        <button onclick="closeModal()" class="text-gray-300 hover:text-white font-bold">✕</button>
                    </div>
                    <div id="st-conflict-alert" class="hidden mb-4 p-3 rounded-xl bg-red-600/25 border border-red-500 text-red-200 text-xs font-semibold"></div>
                    <form onsubmit="saveShowtimeForm(event, '${editId || ''}')" class="space-y-4 text-sm">
                        <div>
                            <label class="block text-xs font-bold text-gray-300 mb-1">Chọn phim</label>
                            <select id="st-movie" onchange="previewShowtimeCalc('${editId || ''}')" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-3.5 py-2.5 text-white">
                                ${state.movies.map(m => `<option value="${m.id}" ${m.id===defMovieId?'selected':''}>${m.title} (${m.duration})</option>`).join('')}
                            </select>
                        </div>
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label class="block text-xs font-bold text-gray-300 mb-1">Phòng chiếu</label>
                                <select id="st-room" onchange="previewShowtimeCalc('${editId || ''}')" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-3.5 py-2.5 text-white">
                                    ${ROOM_LIST.map(r => `<option value="${r}" ${r===defRoom?'selected':''}>Phòng ${r}</option>`).join('')}
                                </select>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-300 mb-1">Định dạng</label>
                                <select id="st-format" onchange="previewShowtimeCalc('${editId || ''}')" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-3.5 py-2.5 text-white">
                                    ${['2D','3D','IMAX'].map(f => `<option value="${f}" ${f===defFmt?'selected':''}>${f}</option>`).join('')}
                                </select>
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label class="block text-xs font-bold text-gray-300 mb-1">Ngày chiếu</label>
                                <select id="st-date" onchange="previewShowtimeCalc('${editId || ''}')" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-3.5 py-2.5 text-white">
                                    ${AVAILABLE_DATES.map(d => `<option value="${d}" ${d===defDate?'selected':''}>${d}</option>`).join('')}
                                </select>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-300 mb-1">Giờ bắt đầu</label>
                                <input id="st-start" type="time" value="${defStart}" onchange="previewShowtimeCalc('${editId || ''}')" required class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-3.5 py-2.5 text-white">
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-3">
                            <div class="bg-[#2c221e]/70 p-3 rounded-xl border border-white/10">
                                <div class="text-[11px] text-gray-400">Giờ kết thúc (+15p dọn phòng)</div>
                                <div id="st-end-preview" class="font-extrabold text-amber-300 mt-0.5">--:--</div>
                            </div>
                            <div class="bg-[#2c221e]/70 p-3 rounded-xl border border-white/10">
                                <div class="text-[11px] text-gray-400">Giá vé cơ bản tự động</div>
                                <div id="st-price-preview" class="font-extrabold text-emerald-300 mt-0.5">--</div>
                            </div>
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-gray-300 mb-1">Trạng thái</label>
                            <select id="st-status" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-3.5 py-2.5 text-white">
                                ${['Đang mở bán','Sắp chiếu','Đã chiếu','Đã hủy'].map(st => `<option value="${st}" ${st===defStatus?'selected':''}>${st}</option>`).join('')}
                            </select>
                        </div>
                        <div class="flex justify-end gap-2.5 pt-2">
                            <button type="button" onclick="closeModal()" class="px-5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold">Hủy</button>
                            <button type="submit" class="px-6 py-2 rounded-full bg-[#E01616] hover:bg-red-700 text-white text-sm font-bold shadow">Lưu suất chiếu</button>
                        </div>
                    </form>
                </div>
            `);
            previewShowtimeCalc(editId || '');
        }

        function findShowtimeConflict(room, date, startTime, endTime, ignoreId = '') {
            const s1 = timeToMinutes(startTime), e1 = timeToMinutes(endTime);
            return state.showtimes.find(s => {
                if (s.id === ignoreId || s.status === 'Đã hủy') return false;
                if (Number(s.room) !== Number(room) || s.date !== date) return false;
                const s2 = timeToMinutes(s.startTime), e2 = timeToMinutes(s.endTime);
                return s1 < e2 && e1 > s2;
            });
        }

        function previewShowtimeCalc(ignoreId = '') {
            const movieId = Number(document.getElementById('st-movie').value);
            const room = Number(document.getElementById('st-room').value);
            const date = document.getElementById('st-date').value;
            const start = document.getElementById('st-start').value;
            const fmt = document.getElementById('st-format').value;
            const m = state.movies.find(x => x.id === movieId) || state.movies[0];
            const end = calcEndTime(start, m.durationMin);
            const price = calcDefaultBasePrice(date, start, fmt);
            document.getElementById('st-end-preview').textContent = end;
            document.getElementById('st-price-preview').textContent = formatVND(price);

            const conflict = findShowtimeConflict(room, date, start, end, ignoreId);
            const alertBox = document.getElementById('st-conflict-alert');
            if (conflict) {
                const cm = state.movies.find(x => x.id === conflict.movieId);
                alertBox.innerHTML = `⚠️ XUNG ĐỘT LỊCH CHIẾU: Phòng ${room} ngày ${date} đã có suất <strong>${cm ? cm.shortTitle : conflict.id}</strong> (${conflict.startTime} – ${conflict.endTime}). Vui lòng chọn giờ hoặc phòng khác!`;
                alertBox.classList.remove('hidden');
            } else {
                alertBox.classList.add('hidden');
            }
        }

        function saveShowtimeForm(e, editId) {
            e.preventDefault();
            const movieId = Number(document.getElementById('st-movie').value);
            const room = Number(document.getElementById('st-room').value);
            const date = document.getElementById('st-date').value;
            const startTime = document.getElementById('st-start').value;
            const format = document.getElementById('st-format').value;
            const status = document.getElementById('st-status').value;
            const m = state.movies.find(x => x.id === movieId) || state.movies[0];
            const endTime = calcEndTime(startTime, m.durationMin);

            if (status !== 'Đã hủy') {
                const conflict = findShowtimeConflict(room, date, startTime, endTime, editId);
                if (conflict) {
                    previewShowtimeCalc(editId);
                    showToast('Không thể lưu do trùng lịch phòng chiếu!', 'error');
                    return;
                }
            }

            const basePrice = calcDefaultBasePrice(date, startTime, format);
            if (editId) {
                const idx = state.showtimes.findIndex(s => s.id === editId);
                if (idx > -1) state.showtimes[idx] = { ...state.showtimes[idx], movieId, room, date, startTime, endTime, format, basePrice, status };
                showToast(`Đã cập nhật suất chiếu ${editId}!`);
            } else {
                const newId = 'ST' + String(Math.floor(100 + Math.random() * 899));
                state.showtimes.push({ id: newId, movieId, room, date, startTime, endTime, format, basePrice, status });
                showToast(`Đã thêm suất chiếu ${newId} và đồng bộ sang trang Khách hàng!`);
            }
            saveState();
            closeModal();
            renderApp();
        }

        function duplicateShowtime(id) {
            const orig = state.showtimes.find(s => s.id === id);
            if (!orig) return;
            const nextDateIdx = (AVAILABLE_DATES.indexOf(orig.date) + 1) % AVAILABLE_DATES.length;
            const nextDate = AVAILABLE_DATES[nextDateIdx];
            if (findShowtimeConflict(orig.room, nextDate, orig.startTime, orig.endTime)) {
                showToast(`Phòng ${orig.room} ngày ${nextDate} lúc ${orig.startTime} đã có lịch!`, 'error');
                return;
            }
            const newId = 'ST' + String(Math.floor(100 + Math.random() * 899));
            state.showtimes.push({ ...orig, id: newId, date: nextDate, basePrice: calcDefaultBasePrice(nextDate, orig.startTime, orig.format) });
            saveState();
            showToast(`Đã nhân bản suất ${id} sang ngày ${nextDate} (${newId})`);
            renderApp();
        }

        function deleteShowtime(id) {
            state.showtimes = state.showtimes.filter(s => s.id !== id);
            saveState();
            showToast(`Đã xóa suất chiếu ${id}`, 'info');
            renderApp();
        }

        // ============================================================
        // 5B. THỐNG KÊ BÁO CÁO (CHART.JS + KPI + CSV + PRINT)
        // ============================================================
        function getFilteredTicketsForStats() {
            return state.tickets.filter(t => {
                if (t.status === 'Đã hủy') return false;
                if (state.statsRange === 'today' && t.date !== '11-12-2026') return false;
                if (state.statsMovie !== 'all' && String(t.movieId) !== String(state.statsMovie)) return false;
                if (state.statsRoom !== 'all' && String(t.room) !== String(state.statsRoom)) return false;
                return true;
            });
        }

        function renderAdminStats() {
            const list = getFilteredTicketsForStats();
            const canExport = hasPermission('stats', 'export');
            const totalRev = list.reduce((s, t) => s + t.total, 0);
            const totalSeats = list.reduce((s, t) => s + t.seats.length, 0);
            const onlineCount = list.filter(t => (t.channel || 'Online') === 'Online').reduce((s, t) => s + t.seats.length, 0);
            const counterCount = totalSeats - onlineCount;

            const byMovie = {};
            list.forEach(t => {
                if (!byMovie[t.movieId]) byMovie[t.movieId] = { title: t.movieTitle, tickets: 0, rev: 0, shows: new Set() };
                byMovie[t.movieId].tickets += t.seats.length;
                byMovie[t.movieId].rev += t.total;
                byMovie[t.movieId].shows.add(t.showtimeId || `${t.date}_${t.time}`);
            });
            const movieRows = Object.values(byMovie).sort((a, b) => b.rev - a.rev);
            const topMovie = movieRows[0] ? movieRows[0].title : 'Chưa có dữ liệu';
            const avgOccupancy = state.showtimes.length ? Math.min(98, Math.round((totalSeats / (Math.max(1, state.showtimes.length) * 18)) * 100)) : 0;

            setTimeout(() => initStatsCharts(list, movieRows), 40);

            return `
                <div class="space-y-6">
                    <div class="bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-xl flex flex-wrap items-center justify-between gap-4 no-print">
                        <div>
                            <h1 class="text-xl sm:text-2xl font-extrabold">Thống kê báo cáo</h1>
                            <p class="text-xs text-gray-300 mt-0.5">Tự động cập nhật theo dữ liệu vé bán ra thời gian thực</p>
                        </div>
                        <div class="flex flex-wrap items-center gap-2.5 text-xs">
                            <select onchange="state.statsRange=this.value; renderApp();" class="bg-[#2c221e] text-white border border-white/15 rounded-lg px-3 py-2">
                                <option value="all" ${state.statsRange==='all'?'selected':''}>Toàn bộ thời gian</option>
                                <option value="today" ${state.statsRange==='today'?'selected':''}>Hôm nay (11-12-2026)</option>
                                <option value="7days" ${state.statsRange==='7days'?'selected':''}>7 ngày qua</option>
                                <option value="dec2026" ${state.statsRange==='dec2026'?'selected':''}>Tháng 12/2026</option>
                            </select>
                            <select onchange="state.statsMovie=this.value; renderApp();" class="bg-[#2c221e] text-white border border-white/15 rounded-lg px-3 py-2">
                                <option value="all">Tất cả phim</option>
                                ${state.movies.map(m => `<option value="${m.id}" ${String(state.statsMovie)===String(m.id)?'selected':''}>${m.shortTitle}</option>`).join('')}
                            </select>
                            <select onchange="state.statsRoom=this.value; renderApp();" class="bg-[#2c221e] text-white border border-white/15 rounded-lg px-3 py-2">
                                <option value="all">Tất cả phòng</option>
                                ${ROOM_LIST.map(r => `<option value="${r}" ${String(state.statsRoom)===String(r)?'selected':''}>Phòng ${r}</option>`).join('')}
                            </select>
                            <button onclick="${canExport ? 'exportStatsCSV()' : `showToast('Không có quyền xuất báo cáo!','error')`}"
                                class="px-4 py-2 rounded-lg font-bold transition ${canExport ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-gray-600 text-gray-300 cursor-not-allowed'}">
                                ⬇ Xuất CSV (Excel)
                            </button>
                            <button onclick="${canExport ? 'window.print()' : `showToast('Không có quyền in báo cáo!','error')`}"
                                class="px-4 py-2 rounded-lg font-bold transition ${canExport ? 'bg-[#2B8CE6] hover:bg-blue-600 text-white' : 'bg-gray-600 text-gray-300 cursor-not-allowed'}">
                                🖨 In báo cáo
                            </button>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <div class="flex items-center justify-between text-xs text-gray-300">
                                <span>Tổng doanh thu</span>
                                <span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">+14.2%</span>
                            </div>
                            <div class="text-2xl font-black text-amber-300 mt-2">${formatVND(totalRev)}</div>
                            <div class="text-[11px] text-gray-400 mt-1">Từ ${list.length} đơn hàng hợp lệ</div>
                        </div>
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <div class="text-xs text-gray-300">Tổng vé đã bán</div>
                            <div class="text-2xl font-black text-white mt-2">${totalSeats} vé</div>
                            <div class="text-[11px] text-gray-400 mt-1">Online: <strong class="text-[#8db0cc]">${onlineCount}</strong> • Tại quầy: <strong class="text-amber-200">${counterCount}</strong></div>
                        </div>
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <div class="text-xs text-gray-300">Tỷ lệ lấp đầy ghế TB</div>
                            <div class="text-2xl font-black text-emerald-300 mt-2">${avgOccupancy}%</div>
                            <div class="w-full h-1.5 bg-white/10 rounded-full mt-2 overflow-hidden"><div class="h-full bg-emerald-400" style="width:${avgOccupancy}%"></div></div>
                        </div>
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <div class="text-xs text-gray-300">Phim doanh thu cao nhất</div>
                            <div class="text-base font-black text-[#8db0cc] mt-2 line-clamp-2">${topMovie}</div>
                            <div class="text-[11px] text-gray-400 mt-1">${movieRows[0] ? formatVND(movieRows[0].rev) : '0đ'}</div>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <h3 class="text-sm font-extrabold mb-3">Doanh thu &amp; Số vé bán ra theo ngày</h3>
                            <div class="h-64"><canvas id="chart-daily"></canvas></div>
                        </div>
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <h3 class="text-sm font-extrabold mb-3">Top phim doanh thu cao nhất</h3>
                            <div class="h-64"><canvas id="chart-top-movies"></canvas></div>
                        </div>
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <h3 class="text-sm font-extrabold mb-3">Cơ cấu doanh thu theo loại ghế</h3>
                            <div class="h-64 flex items-center justify-center"><canvas id="chart-seat-types"></canvas></div>
                        </div>
                        <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                            <h3 class="text-sm font-extrabold mb-3">Tỷ trọng phương thức thanh toán</h3>
                            <div class="h-64 flex items-center justify-center"><canvas id="chart-payment-methods"></canvas></div>
                        </div>
                    </div>

                    <div class="print-card bg-[#3b302c] rounded-2xl p-5 border border-white/10 shadow-lg">
                        <h3 class="text-base font-extrabold mb-4">Bảng doanh thu chi tiết theo phim</h3>
                        <div class="overflow-x-auto">
                            <table class="w-full text-xs sm:text-sm text-left min-w-[680px]">
                                <thead>
                                    <tr class="border-b border-white/15 text-gray-300">
                                        <th class="pb-3">Tên phim</th>
                                        <th class="pb-3 text-center">Số suất</th>
                                        <th class="pb-3 text-center">Vé đã bán</th>
                                        <th class="pb-3">Tỷ lệ lấp đầy</th>
                                        <th class="pb-3 text-right">Doanh thu (VNĐ)</th>
                                        <th class="pb-3 text-right">Đóng góp</th>
                                    </tr>
                                </thead>
                                <tbody class="divide-y divide-white/10">
                                    ${movieRows.map(r => {
                                        const share = totalRev ? ((r.rev / totalRev) * 100).toFixed(1) : 0;
                                        const occ = Math.min(100, Math.round((r.tickets / (r.shows.size * 12)) * 100));
                                        return `
                                            <tr>
                                                <td class="py-3 font-bold">${r.title}</td>
                                                <td class="py-3 text-center">${r.shows.size}</td>
                                                <td class="py-3 text-center font-semibold">${r.tickets}</td>
                                                <td class="py-3 w-40">
                                                    <div class="flex justify-between text-[11px] mb-1"><span>${occ}%</span></div>
                                                    <div class="w-full h-1.5 bg-white/10 rounded-full overflow-hidden"><div class="h-full bg-[#8db0cc]" style="width:${occ}%"></div></div>
                                                </td>
                                                <td class="py-3 text-right font-bold text-amber-300">${formatVND(r.rev)}</td>
                                                <td class="py-3 text-right font-bold text-emerald-300">${share}%</td>
                                            </tr>
                                        `;
                                    }).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            `;
        }

        function initStatsCharts(tickets, movieRows) {
            Object.values(chartInstances).forEach(ch => { try { ch.destroy(); } catch (e) {} });
            chartInstances = {};
            if (typeof Chart === 'undefined') return;

            const textColor = '#e5e7eb';
            const gridColor = 'rgba(255,255,255,0.08)';

            const dayMap = {};
            AVAILABLE_DATES.slice(0, 5).forEach(d => dayMap[d] = { rev: 0, count: 0 });
            tickets.forEach(t => {
                if (!dayMap[t.date]) dayMap[t.date] = { rev: 0, count: 0 };
                dayMap[t.date].rev += t.total;
                dayMap[t.date].count += t.seats.length;
            });
            const dLabels = Object.keys(dayMap);
            const c1 = document.getElementById('chart-daily');
            if (c1) {
                chartInstances.daily = new Chart(c1, {
                    data: {
                        labels: dLabels,
                        datasets: [
                            { type: 'bar', label: 'Doanh thu (VNĐ)', data: dLabels.map(d => dayMap[d].rev), backgroundColor: '#8db0cc', borderRadius: 6, yAxisID: 'y' },
                            { type: 'line', label: 'Số vé', data: dLabels.map(d => dayMap[d].count), borderColor: '#facc15', backgroundColor: '#facc15', tension: 0.35, yAxisID: 'y1' }
                        ]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { labels: { color: textColor } } },
                        scales: {
                            x: { ticks: { color: textColor }, grid: { color: gridColor } },
                            y: { position: 'left', ticks: { color: textColor }, grid: { color: gridColor } },
                            y1: { position: 'right', ticks: { color: '#facc15' }, grid: { drawOnChartArea: false } }
                        }
                    }
                });
            }

            const c2 = document.getElementById('chart-top-movies');
            if (c2) {
                const top = movieRows.slice(0, 5);
                chartInstances.top = new Chart(c2, {
                    type: 'bar',
                    data: {
                        labels: top.map(x => x.title.length > 22 ? x.title.slice(0, 22) + '…' : x.title),
                        datasets: [{ label: 'Doanh thu (VNĐ)', data: top.map(x => x.rev), backgroundColor: '#2B8CE6', borderRadius: 6 }]
                    },
                    options: {
                        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                            x: { ticks: { color: textColor }, grid: { color: gridColor } },
                            y: { ticks: { color: textColor }, grid: { display: false } }
                        }
                    }
                });
            }

            const seatRev = { normal: 0, vip: 0, sweetbox: 0 };
            tickets.forEach(t => {
                t.seats.forEach(code => {
                    const info = getSeatTypeAndPrice(code, t.date, t.time, t.room);
                    seatRev[info.key] += info.price;
                });
            });
            const c3 = document.getElementById('chart-seat-types');
            if (c3) {
                chartInstances.seats = new Chart(c3, {
                    type: 'doughnut',
                    data: {
                        labels: ['Ghế thường', 'Ghế VIP', 'Sweetbox'],
                        datasets: [{ data: [seatRev.normal, seatRev.vip, seatRev.sweetbox], backgroundColor: ['#a9d1f7', '#fef08a', '#f472b6'], borderWidth: 0 }]
                    },
                    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: textColor } } } }
                });
            }

            const pm = { VietQR: 0, VNPAY: 0, Momo: 0 };
            tickets.forEach(t => { pm[t.method] = (pm[t.method] || 0) + t.total; });
            const c4 = document.getElementById('chart-payment-methods');
            if (c4) {
                chartInstances.pm = new Chart(c4, {
                    type: 'doughnut',
                    data: {
                        labels: ['VietQR', 'VNPAY', 'Momo'],
                        datasets: [{ data: [pm.VietQR, pm.VNPAY, pm.Momo], backgroundColor: ['#2B8CE6', '#10b981', '#db2777'], borderWidth: 0 }]
                    },
                    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: textColor } } } }
                });
            }
        }

        function exportStatsCSV() {
            const list = getFilteredTicketsForStats();
            const header = ['Ma ve', 'Khach hang', 'Phim', 'Ngay chieu', 'Gio chieu', 'Phong', 'Ghe', 'Phuong thuc', 'Tong tien (VND)', 'Trang thai'];
            const rows = list.map(t => [t.id, t.customer, t.movieTitle, t.date, t.time, t.room, t.seats.join(' '), t.method, t.total, t.status]);
            const csv = '\uFEFF' + [header, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = `BaoCao_CineStar_${new Date().toISOString().slice(0,10)}.csv`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('Đã xuất tệp báo cáo CSV thành công!');
        }

        // ============================================================
        // 5C. 3 PHÂN HỆ ADMIN KHÁC (TÀI KHOẢN, SƠ ĐỒ PHÒNG, VÉ ĐÃ BÁN)
        // ============================================================
        // ============================================================
        // 5B. QUẢN LÝ PHIM (CHỈ ADMIN)
        // ============================================================
        function renderAdminMovies() {
            const q = (state.adminMovieSearch || '').toLowerCase();
            const list = state.movies.filter(m => `${m.title} ${m.genre || ''}`.toLowerCase().includes(q));
            return `
                <div class="bg-[#3b302c] rounded-2xl p-6 border border-white/10 shadow-2xl space-y-5">
                    <div class="flex flex-wrap justify-between items-center gap-3">
                        <h1 class="text-xl font-extrabold">Quản lý thông tin phim (${list.length})</h1>
                        <div class="flex gap-2 flex-wrap">
                            <input value="${state.adminMovieSearch || ''}" oninput="state.adminMovieSearch=this.value;renderApp()" placeholder="Tìm tên phim, thể loại..." class="bg-[#2c221e] border border-white/15 rounded-xl px-3 py-2 text-xs">
                            <button onclick="openMovieEditor()" class="bg-[#e61919] px-4 py-2 rounded-xl text-xs font-bold">+ Thêm phim</button>
                        </div>
                    </div>
                    <div class="overflow-x-auto"><table class="w-full min-w-[850px] text-sm text-left">
                        <thead><tr class="text-gray-300 border-b border-white/15"><th class="py-3">Phim</th><th>Thể loại</th><th>Thời lượng</th><th>Khởi chiếu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
                        <tbody class="divide-y divide-white/10">${list.map(m=>`<tr><td class="py-3 font-bold">${m.title}</td><td>${m.genre||'—'}</td><td>${m.duration||'—'}</td><td>${m.releaseDate||'—'}</td><td>${m.status==='coming_soon'?'Sắp chiếu':m.status==='hidden'?'Ngừng hiển thị':'Đang chiếu'}</td><td class="py-2 whitespace-nowrap"><button onclick="openMovieEditor(${m.id})" class="px-3 py-1.5 rounded bg-blue-600/70 text-xs">Sửa</button> <button onclick="toggleMovieVisibility(${m.id})" class="px-3 py-1.5 rounded bg-white/10 text-xs">${m.status==='hidden'?'Hiện':'Ẩn'}</button></td></tr>`).join('')}</tbody>
                    </table></div>
                </div>`;
        }

        function openMovieEditor(movieId=null) {
            if (state.currentSession?.roleId !== 'admin') return showToast('Chỉ Admin được quản lý phim.','error');
            const m = movieId ? state.movies.find(x=>x.id===movieId) : null;
            openModal(`<form onsubmit="saveMovieForm(event,${movieId ?? 'null'})" class="p-6 space-y-3 max-h-[85vh] overflow-y-auto">
                <div class="flex justify-between items-center"><h3 class="text-lg font-extrabold">${m?'Cập nhật phim':'Thêm phim mới'}</h3><button type="button" onclick="closeModal()">✕</button></div>
                <label class="block text-xs">Tên phim<input id="movie-title" required value="${m?.title||''}" class="w-full mt-1 rounded-lg p-2 text-gray-900"></label>
                <div class="grid grid-cols-2 gap-3"><label class="text-xs">Thể loại<input id="movie-genre" value="${m?.genre||''}" class="w-full mt-1 rounded-lg p-2 text-gray-900"></label><label class="text-xs">Thời lượng<input id="movie-duration" required value="${m?.duration||''}" placeholder="120 phút" class="w-full mt-1 rounded-lg p-2 text-gray-900"></label></div>
                <label class="block text-xs">Nội dung<textarea id="movie-description" rows="3" class="w-full mt-1 rounded-lg p-2 text-gray-900">${m?.description||''}</textarea></label>
                <label class="block text-xs">Đường dẫn ảnh (trong assets/...)<input id="movie-img" value="${m?.img||''}" placeholder="now-showing/tenphim.avif" class="w-full mt-1 rounded-lg p-2 text-gray-900"></label>
                <label class="block text-xs">Trailer (URL nếu có)<input id="movie-trailer" value="${m?.trailer||''}" class="w-full mt-1 rounded-lg p-2 text-gray-900"></label>
                <div class="grid grid-cols-2 gap-3"><label class="text-xs">Ngày khởi chiếu<input id="movie-release" value="${m?.releaseDate||''}" class="w-full mt-1 rounded-lg p-2 text-gray-900"></label><label class="text-xs">Trạng thái<select id="movie-status" class="w-full mt-1 rounded-lg p-2 text-gray-900"><option value="now_showing" ${m?.status==='now_showing'?'selected':''}>Đang chiếu</option><option value="coming_soon" ${m?.status==='coming_soon'?'selected':''}>Sắp chiếu</option><option value="hidden" ${m?.status==='hidden'?'selected':''}>Ngừng hiển thị</option></select></label></div>
                <button class="w-full bg-[#e61919] rounded-xl py-3 font-bold">Lưu thông tin phim</button>
            </form>`);
        }

        function saveMovieForm(e,movieId) {
            e.preventDefault();
            if (state.currentSession?.roleId !== 'admin') return showToast('Không có quyền cập nhật phim.','error');
            const data={title:document.getElementById('movie-title').value.trim(),genre:document.getElementById('movie-genre').value.trim(),duration:document.getElementById('movie-duration').value.trim(),description:document.getElementById('movie-description').value.trim(),img:document.getElementById('movie-img').value.trim(),trailer:document.getElementById('movie-trailer').value.trim(),releaseDate:document.getElementById('movie-release').value.trim(),status:document.getElementById('movie-status').value};
            if(!data.title||!data.duration) return showToast('Vui lòng nhập tên phim và thời lượng.','error');
            if(movieId){const m=state.movies.find(x=>x.id===movieId);if(m)Object.assign(m,data);}
            else {const id=Math.max(0,...state.movies.map(x=>Number(x.id)||0))+1;state.movies.push({id,...data,shortTitle:data.title.split('-')[0].trim(),age:'T13',format:'2D',durationMin:parseInt(data.duration,10)||120,country:'',director:'',cast:'',c1:'#374151',c2:'#111827'});}
            saveState();closeModal();renderApp();showToast('Đã lưu thông tin phim.');
        }
        function toggleMovieVisibility(id){if(state.currentSession?.roleId!=='admin')return showToast('Không có quyền.','error');const m=state.movies.find(x=>x.id===id);if(!m)return;m.status=m.status==='hidden'?'now_showing':'hidden';saveState();renderApp();}

        // ============================================================
        // 5C. BÁN VÉ TẠI QUẦY (NHÂN VIÊN BÁN VÉ)
        // ============================================================
        function renderCounterSales(){
            if(!hasPermission('sales','view'))return '<div class="p-8">Bạn không có quyền bán vé.</div>';
            const st=state.showtimes.find(x=>x.id===state.posShowtimeId)||state.showtimes[0];
            if(!st)return '<div class="p-8">Chưa có suất chiếu.</div>';
            const movie=state.movies.find(x=>x.id===st.movieId)||{};
            const booked=getBookedSeatsForShowtime(st.id),maint=state.maintenanceSeatsByRoom[st.room]||[];
            const seats=[...Array.from('ABCDEFGHIJK').flatMap(r=>Array.from({length:18},(_,i)=>`${r}${18-i}`)),...Array.from({length:16},(_,i)=>`L${16-i}`)];
            const selected=state.posSeats;
            const subtotal=selected.reduce((sum,c)=>sum+getSeatTypeAndPrice(c,st.date,st.startTime,st.room).price,0);
            const d=Math.max(0,Math.min(100,Number(state.posDiscountValue)||0));
            const discount=state.posDiscountType==='percent'?Math.round(subtotal*d/100):Math.min(subtotal,d);
            return `<div class="bg-[#3b302c] rounded-2xl p-5 sm:p-6 border border-white/10 space-y-5">
                <div class="flex flex-wrap justify-between items-center gap-3"><div><h1 class="text-xl font-extrabold">Bán vé tại quầy</h1><p class="text-xs text-gray-300 mt-1">Nhân viên tra cứu suất, chọn ghế, áp dụng giảm giá, thu tiền và in vé.</p></div><span class="text-xs bg-emerald-700/40 text-emerald-200 px-3 py-2 rounded-lg">NV: ${state.currentSession?.name||''}</span></div>
                <div class="grid md:grid-cols-3 gap-3"><label class="text-xs">Chọn suất chiếu<select onchange="state.posShowtimeId=this.value;state.posSeats=[];renderApp()" class="w-full mt-1 bg-[#2c221e] border border-white/15 rounded-lg p-2">${state.showtimes.filter(x=>x.status!=='Đã hủy').map(x=>{const mm=state.movies.find(m=>m.id===x.movieId);return `<option value="${x.id}" ${x.id===st.id?'selected':''}>${mm?.shortTitle||mm?.title||'Phim'} • ${x.date} ${x.startTime} • P.${x.room}</option>`}).join('')}</select></label>
                <label class="text-xs">Tên khách hàng<input id="pos-customer" value="${state.posCustomerName}" oninput="state.posCustomerName=this.value" placeholder="Khách mua vé" class="w-full mt-1 bg-[#2c221e] border border-white/15 rounded-lg p-2"></label>
                <label class="text-xs">Số điện thoại<input id="pos-phone" value="${state.posCustomerPhone}" oninput="state.posCustomerPhone=this.value" placeholder="Không bắt buộc" class="w-full mt-1 bg-[#2c221e] border border-white/15 rounded-lg p-2"></label></div>
                <div class="rounded-xl bg-[#2c221e] p-4 space-y-2"><div class="text-center font-bold text-xs tracking-widest text-gray-300">MÀN HÌNH</div><div class="h-1.5 rounded-full bg-gradient-to-r from-transparent via-sky-300 to-transparent"></div><div class="text-xs text-center text-gray-400">Phim: ${movie.title||''} • Phòng ${st.room} • ${st.date} • ${st.startTime}</div>
                <div class="overflow-x-auto"><div class="min-w-[570px] flex flex-col items-center gap-1.5 py-3">${Array.from('ABCDEFGHIJK').map(r=>`<div class="flex gap-1">${Array.from({length:18},(_,i)=>`${r}${18-i}`).map(code=>{const taken=booked.includes(code),blocked=maint.includes(code),on=selected.includes(code);const color=taken?'bg-red-600 text-white':blocked?'bg-slate-600 text-white':on?'bg-emerald-500 text-white':'bg-sky-100 text-slate-900';return `<button ${taken||blocked?'disabled':''} onclick="togglePosSeat('${code}')" class="w-7 h-7 rounded text-[9px] font-bold ${color}">${code}</button>`}).join('')}</div>`).join('')}<div class="flex gap-1 mt-1">${Array.from({length:16},(_,i)=>`L${16-i}`).map(code=>{const taken=booked.includes(code),blocked=maint.includes(code),on=selected.includes(code);const color=taken?'bg-red-600 text-white':blocked?'bg-slate-600 text-white':on?'bg-emerald-500 text-white':'bg-pink-200 text-slate-900';return `<button ${taken||blocked?'disabled':''} onclick="togglePosSeat('${code}')" class="w-7 h-7 rounded text-[9px] font-bold ${color}">${code}</button>`}).join('')}</div></div></div>
                <div class="flex flex-wrap gap-4 text-[11px] text-gray-300"><span>🟦 Còn trống</span><span>🟩 Đang chọn</span><span>🟥 Đã bán/giữ</span><span>⬛ Bảo trì</span></div>
                <div class="grid md:grid-cols-3 gap-3"><label class="text-xs">Loại giảm giá<select onchange="state.posDiscountType=this.value;renderApp()" class="w-full mt-1 bg-[#2c221e] rounded-lg p-2"><option value="percent" ${state.posDiscountType==='percent'?'selected':''}>Theo phần trăm (%)</option><option value="amount" ${state.posDiscountType==='amount'?'selected':''}>Theo số tiền (đ)</option></select></label><label class="text-xs">Mức giảm<input type="number" min="0" value="${state.posDiscountValue}" onchange="state.posDiscountValue=this.value;renderApp()" class="w-full mt-1 bg-[#2c221e] rounded-lg p-2"></label><label class="text-xs">Lý do giảm giá<input value="${state.posDiscountReason}" oninput="state.posDiscountReason=this.value" placeholder="Sinh viên / thành viên / ưu đãi..." class="w-full mt-1 bg-[#2c221e] rounded-lg p-2"></label><label class="text-xs">Phương thức thanh toán<select onchange="state.posPaymentMethod=this.value;renderApp()" class="w-full mt-1 bg-[#2c221e] rounded-lg p-2">${['Tiền mặt','Chuyển khoản ngân hàng','Quét mã QR'].map(x=>`<option ${state.posPaymentMethod===x?'selected':''}>${x}</option>`).join('')}</select></label></div>
                <div id="pos-summary" class="rounded-xl bg-[#2c221e] p-4 flex flex-wrap justify-between gap-3 text-sm"><span>${selected.length} ghế: ${selected.join(', ')||'Chưa chọn'}</span><span>Tạm tính ${formatVND(subtotal)} • Giảm ${formatVND(discount)} • <b class="text-amber-300">Cần thu ${formatVND(subtotal-discount)}</b></span></div>
                <div class="flex justify-end"><button onclick="completeCounterSale()" class="bg-[#e61919] hover:bg-red-700 px-6 py-3 rounded-xl font-bold">Xác nhận thanh toán &amp; in vé</button></div>
            </div>`;
        }
        function togglePosSeat(code){const st=state.showtimes.find(x=>x.id===state.posShowtimeId);if(!st)return;const booked=getBookedSeatsForShowtime(st.id),maint=state.maintenanceSeatsByRoom[st.room]||[];if(booked.includes(code)||maint.includes(code))return showToast('Ghế đã được bán/giữ hoặc đang bảo trì.','error');const i=state.posSeats.indexOf(code);if(i>=0)state.posSeats.splice(i,1);else state.posSeats.push(code);renderApp();}
        function updatePosSummary(){renderApp();}
        async function completeCounterSale(){
            if(!hasPermission('sales','create'))return showToast('Bạn không có quyền bán vé.','error');
            const st=state.showtimes.find(x=>x.id===state.posShowtimeId);if(!st)return showToast('Suất chiếu không tồn tại.','error');
            if(!state.posSeats.length)return showToast('Vui lòng chọn ít nhất một ghế.','error');
            const booked=getBookedSeatsForShowtime(st.id),maint=state.maintenanceSeatsByRoom[st.room]||[];
            const conflicts=state.posSeats.filter(c=>booked.includes(c)||maint.includes(c));if(conflicts.length){state.posSeats=state.posSeats.filter(c=>!conflicts.includes(c));renderApp();return showToast(`Ghế ${conflicts.join(', ')} vừa được giữ/bán. Vui lòng chọn lại.`,'error');}
            const movie=state.movies.find(x=>x.id===st.movieId)||{};const subtotal=state.posSeats.reduce((sum,c)=>sum+getSeatTypeAndPrice(c,st.date,st.startTime,st.room).price,0);const v=Math.max(0,Number(state.posDiscountValue)||0);const discount=state.posDiscountType==='percent'?Math.round(subtotal*Math.min(v,100)/100):Math.min(subtotal,v);const total=subtotal-discount;
            const order={id:`QUAY-${Date.now()}`,showtimeId:st.id,movieId:st.movieId,movieTitle:movie.title||'Phim',date:st.date,time:st.startTime,room:st.room,seats:[...state.posSeats],subtotal,discount,total,method:state.posPaymentMethod,discountReason:state.posDiscountReason.trim(),channel:'Tại quầy',customer:state.posCustomerName.trim()||'Khách mua tại quầy',customerPhone:state.posCustomerPhone.trim(),staff:state.currentSession.name,staffId:state.currentSession.id,status:'Đã thanh toán',paymentStatus:'Thành công',paidAt:new Date().toISOString(),ticketCode:`TICKET-${Date.now()}`};
            try {
                await CINESTAR_API.request('/counter-sales', {
                    method: 'POST',
                    body: JSON.stringify({ order, showtime: st })
                });
                await CINESTAR_API.refreshSeats();
            } catch (error) {
                showToast(error.message || 'Không thể ghi nhận vé trên SQL Server. Chưa phát hành vé.', 'error');
                await CINESTAR_API.refreshSeats().catch(() => {});
                renderApp();
                return;
            }
            state.tickets.unshift(order);state.bookedSeatsByShowtime[st.id]=[...new Set([...(state.bookedSeatsByShowtime[st.id]||[]),...state.posSeats])];state.selectedTicketId=order.id;state.posSeats=[];state.posDiscountValue=0;state.posDiscountReason='';state.posCustomerName='';state.posCustomerPhone='';saveState();renderApp();showToast('Đã ghi nhận thanh toán tại quầy và phát hành vé.');printCounterTicket(order.id);
        }
        function printCounterTicket(id){const t=state.tickets.find(x=>x.id===id);if(!t)return;openModal(`<div id="print-ticket" class="bg-white text-gray-900 rounded-xl p-6 max-w-md mx-auto"><div class="text-center border-b-2 border-dashed border-gray-400 pb-3"><h2 class="text-2xl font-black">CineStar</h2><p class="text-xs">VÉ XEM PHIM • ${t.channel}</p></div><div class="py-4 space-y-2 text-sm"><div class="font-bold text-lg">${t.movieTitle}</div><div>Ngày: ${t.date} • Giờ: ${t.time}</div><div>Phòng: ${t.room} • Ghế: <b>${t.seats.join(', ')}</b></div><div>Khách: ${t.customer}</div><div>Phương thức: ${t.method}</div><div>Tạm tính: ${formatVND(t.subtotal||t.total)}</div><div>Giảm giá: ${formatVND(t.discount||0)} ${t.discountReason?`(${t.discountReason})`:''}</div><div class="text-xl font-black border-t pt-2">Tổng thanh toán: ${formatVND(t.total)}</div><div class="text-center font-mono text-xs pt-3">Mã vé: ${t.id}</div><div class="text-center text-[10px]">${t.ticketCode}</div></div><div class="flex gap-2 no-print"><button onclick="closeModal()" class="flex-1 bg-gray-200 rounded-lg py-2">Đóng</button><button onclick="window.print()" class="flex-1 bg-red-600 text-white rounded-lg py-2 font-bold">In vé</button></div></div>`);}

        function renderAdminAccounts() {
            const q = state.adminAccSearch.toLowerCase();
            const list = state.accounts.filter(a => {
                if (state.adminAccRoleFilter !== 'all' && a.roleId !== state.adminAccRoleFilter) return false;
                return a.name.toLowerCase().includes(q) || a.username.toLowerCase().includes(q) || (a.phone || '').includes(q);
            });
            return `
                <div class="bg-[#3b302c] rounded-2xl p-6 border border-white/10 shadow-2xl space-y-5">
                    <div class="flex flex-wrap items-center justify-between gap-4">
                        <h1 class="text-xl font-extrabold">Quản lý tài khoản (${list.length})</h1>
                        <div class="flex flex-wrap gap-2">
                            <input type="text" value="${state.adminAccSearch}" oninput="state.adminAccSearch=this.value; renderApp();" placeholder="Tìm tên, email, SĐT..." class="bg-[#2c221e] text-white border border-white/15 rounded-xl px-3.5 py-2 text-xs">
                            <select onchange="state.adminAccRoleFilter=this.value; renderApp();" class="bg-[#2c221e] text-white border border-white/15 rounded-xl px-3 py-2 text-xs">
                                <option value="all" ${state.adminAccRoleFilter==='all'?'selected':''}>Tất cả vai trò</option>
                                <option value="admin" ${state.adminAccRoleFilter==='admin'?'selected':''}>Admin</option>
                                <option value="staff" ${state.adminAccRoleFilter==='staff'?'selected':''}>Nhân viên bán vé</option>
                                <option value="user" ${state.adminAccRoleFilter==='user'?'selected':''}>Khách hàng</option>
                            </select>
                            <button onclick="openAddAccountModal()" class="px-4 py-2 rounded-xl text-xs font-bold bg-[#E01616] hover:bg-red-700 text-white">+ Thêm tài khoản</button>
                        </div>
                    </div>
                    <div class="overflow-x-auto">
                        <table class="w-full text-xs sm:text-sm text-left min-w-[700px]">
                            <thead>
                                <tr class="border-b border-white/15 text-gray-300">
                                    <th class="pb-3">Họ tên</th><th class="pb-3">Email / Username</th><th class="pb-3">SĐT</th><th class="pb-3">Vai trò</th><th class="pb-3">Trạng thái</th><th class="pb-3 text-right">Thao tác</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-white/10">
                                ${list.map(a => {
                                    const r = ROLE_META[a.roleId] || ROLE_META.user;
                                    const isSelf = state.currentSession && a.id === state.currentSession.id;
                                    return `
                                        <tr>
                                            <td class="py-3 font-bold">${a.name} ${isSelf ? '<span class="text-[10px] text-amber-300">(Bạn)</span>' : ''}</td>
                                            <td class="py-3">${a.username}</td>
                                            <td class="py-3">${a.phone}</td>
                                            <td class="py-3"><span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold text-white" style="background:${r.color}">${r.name}</span></td>
                                            <td class="py-3"><span class="text-xs font-bold ${a.active?'text-emerald-300':'text-red-400'}">${a.active?'Hoạt động':'Đã khóa'}</span></td>
                                            <td class="py-3 text-right space-x-1 whitespace-nowrap">
                                                <button onclick="openAddAccountModal(${a.id})" class="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-xs">Sửa</button>
                                                <button ${isSelf?'disabled':''} onclick="toggleAccountStatus(${a.id})" class="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-xs disabled:opacity-40">${a.active?'Khóa':'Mở'}</button>
                                                <button ${isSelf?'disabled':''} onclick="deleteAccount(${a.id})" class="px-2.5 py-1 rounded bg-[#E01616]/50 hover:bg-[#E01616] text-xs disabled:opacity-40">Xóa</button>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
        }

        function openAddAccountModal(editId = null) {
            const editing = editId ? state.accounts.find(a => a.id === editId) : null;
            openModal(`
                <div class="p-6">
                    <h3 class="text-lg font-extrabold mb-4">${editing ? 'Chỉnh sửa tài khoản' : 'Thêm tài khoản mới'}</h3>
                    <form onsubmit="submitNewAccount(event, ${editId || 'null'})" class="space-y-3 text-sm">
                        <input id="na-name" required value="${editing ? editing.name : ''}" placeholder="Họ tên" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-4 py-2.5 text-white">
                        <input id="na-user" type="email" required value="${editing ? editing.username : ''}" placeholder="Email / Tên đăng nhập" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-4 py-2.5 text-white">
                        <input id="na-pass" type="text" ${editing ? '' : 'required'} value="${editing ? editing.password : '123456'}" placeholder="Mật khẩu" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-4 py-2.5 text-white">
                        <input id="na-phone" required value="${editing ? editing.phone : ''}" placeholder="Số điện thoại" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-4 py-2.5 text-white">
                        <select id="na-role" class="w-full bg-[#2c221e] border border-white/15 rounded-xl px-4 py-2.5 text-white">
                            <option value="user" ${editing?.roleId==='user'?'selected':''}>Khách hàng</option>
                            <option value="staff" ${editing?.roleId==='staff'?'selected':''}>Nhân viên bán vé</option>
                            <option value="admin" ${editing?.roleId==='admin'?'selected':''}>Admin</option>
                        </select>
                        <div class="flex justify-end gap-2 pt-2">
                            <button type="button" onclick="closeModal()" class="px-5 py-2 rounded-full bg-white/10">Hủy</button>
                            <button type="submit" class="px-6 py-2 rounded-full bg-[#E01616] text-white font-bold">${editing ? 'Cập nhật' : 'Thêm'}</button>
                        </div>
                    </form>
                </div>
            `);
        }

        function submitNewAccount(e, editId) {
            e.preventDefault();
            const name = document.getElementById('na-name').value.trim();
            const username = document.getElementById('na-user').value.trim().toLowerCase();
            const password = document.getElementById('na-pass').value.trim() || '123456';
            const phone = document.getElementById('na-phone').value.trim();
            const roleId = document.getElementById('na-role').value;
            if (editId) {
                const idx = state.accounts.findIndex(a => a.id === editId);
                if (idx > -1) state.accounts[idx] = { ...state.accounts[idx], name, username, password, phone, roleId };
                showToast('Đã cập nhật tài khoản!');
            } else {
                if (state.accounts.some(a => a.username.toLowerCase() === username)) {
                    showToast('Email này đã tồn tại!', 'error');
                    return;
                }
                state.accounts.push({ id: Date.now(), name, username, password, phone, roleId, active: true });
                showToast('Đã thêm tài khoản mới!');
            }
            saveState(); closeModal(); renderApp();
        }

        function toggleAccountStatus(id) {
            if (state.currentSession && id === state.currentSession.id) {
                showToast('Không thể khóa tài khoản đang đăng nhập!', 'error');
                return;
            }
            const a = state.accounts.find(x => x.id === id);
            if (a) { a.active = !a.active; saveState(); renderApp(); }
        }

        function deleteAccount(id) {
            const acc = state.accounts.find(x => x.id === id);
            if (!acc) return;
            if (state.currentSession && acc.id === state.currentSession.id) {
                showToast('Không thể xóa tài khoản đang đăng nhập!', 'error');
                return;
            }
            if (acc.roleId === 'admin' && state.accounts.filter(a => a.roleId === 'admin').length <= 1) {
                showToast('Không thể xóa tài khoản Admin cuối cùng!', 'error');
                return;
            }
            state.accounts = state.accounts.filter(x => x.id !== id);
            saveState(); showToast('Đã xóa tài khoản', 'info'); renderApp();
        }

        function renderAdminRooms() {
            const canEdit = hasPermission('rooms', 'edit');
            const room = state.adminSelectedRoom;
            const roomShows = state.showtimes.filter(s => s.room === room);
            const curSt = roomShows.find(s => s.id === state.adminSelectedShowtimeId) || roomShows[0];
            const booked = curSt ? getBookedSeatsForShowtime(curSt.id) : [];
            const maint = state.maintenanceSeatsByRoom[room] || [];
            const rows18 = ['A','B','C','D','E','F','G','H','I','J','K'];

            function adminSeatBtn(code) {
                const isBooked = booked.includes(code);
                const isMaint = maint.includes(code);
                const info = getSeatTypeAndPrice(code, '11-12-2026', '16:50', room);
                let cls = info.key === 'sweetbox' ? 'bg-[#f472b6] text-gray-900' : info.key === 'vip' ? 'bg-[#fef08a] text-gray-900' : 'bg-[#a9d1f7] text-gray-900';
                if (isBooked) cls = 'bg-[#ef4444] text-white';
                if (isMaint) cls = 'bg-[#64748b] text-white ring-1 ring-white/50';
                return `<button onclick="${canEdit ? `applyAdminSeatTool(${room},'${code}')` : `showToast('Không có quyền sửa sơ đồ phòng!','error')`}"
                    class="seat-btn w-7 h-7 rounded text-[10px] font-bold ${cls}">${code}</button>`;
            }

            return `
                <div class="bg-[#3b302c] rounded-2xl p-6 border border-white/10 shadow-2xl space-y-5">
                    <div class="flex flex-wrap items-center justify-between gap-4">
                        <h1 class="text-xl font-extrabold">Quản lý sơ đồ phòng chiếu</h1>
                        <div class="flex flex-wrap gap-2 text-xs">
                            <select onchange="state.adminSelectedRoom=Number(this.value); renderApp();" class="bg-[#2c221e] text-white border border-white/15 rounded-lg px-3 py-2 font-bold">
                                ${ROOM_LIST.map(r => `<option value="${r}" ${r===room?'selected':''}>Phòng chiếu số ${r}</option>`).join('')}
                            </select>
                            <select onchange="state.adminSelectedShowtimeId=this.value; renderApp();" class="bg-[#2c221e] text-white border border-white/15 rounded-lg px-3 py-2">
                                ${roomShows.length ? roomShows.map(s => `<option value="${s.id}" ${curSt && s.id===curSt.id?'selected':''}>${s.id} • ${s.date} (${s.startTime})</option>`).join('') : '<option>Chưa có suất chiếu</option>'}
                            </select>
                        </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-2 text-xs bg-[#2c221e]/70 p-3 rounded-xl border border-white/10">
                        <span class="text-gray-300 font-bold mr-1">Công cụ click ghế:</span>
                        ${[
                            { id: 'maintenance', label: '🛠️ Bật/Tắt Bảo trì', c: 'bg-[#64748b]' },
                            { id: 'normal', label: 'Đặt Ghế thường', c: 'bg-[#a9d1f7] text-gray-900' },
                            { id: 'vip', label: 'Đặt Ghế VIP', c: 'bg-[#fef08a] text-gray-900' },
                            { id: 'sweetbox', label: 'Đặt Sweetbox', c: 'bg-[#f472b6] text-gray-900' }
                        ].map(t => `
                            <button onclick="state.adminSeatTool='${t.id}'; renderApp();"
                                class="px-3 py-1.5 rounded-lg font-bold transition ${state.adminSeatTool===t.id ? `${t.c} ring-2 ring-white` : 'bg-white/10 text-gray-200'}">${t.label}</button>
                        `).join('')}
                    </div>

                    <div class="overflow-x-auto pb-2">
                        <div class="min-w-[600px] max-w-3xl mx-auto flex flex-col items-center gap-1.5">
                            ${rows18.map(r => `<div class="flex gap-1">${Array.from({length:18},(_,i)=>18-i).map(c => adminSeatBtn(`${r}${c}`)).join('')}</div>`).join('')}
                            <div class="flex gap-1 mt-1">${Array.from({length:16},(_,i)=>16-i).map(c => adminSeatBtn(`L${c}`)).join('')}</div>
                        </div>
                    </div>

                    <div class="flex flex-wrap justify-center gap-5 text-xs text-gray-200">
                        <span class="flex items-center gap-1.5"><span class="w-4 h-4 rounded bg-[#a9d1f7]"></span> Ghế thường</span>
                        <span class="flex items-center gap-1.5"><span class="w-4 h-4 rounded bg-[#fef08a]"></span> Ghế VIP</span>
                        <span class="flex items-center gap-1.5"><span class="w-4 h-4 rounded bg-[#f472b6]"></span> Sweetbox</span>
                        <span class="flex items-center gap-1.5"><span class="w-4 h-4 rounded bg-[#ef4444]"></span> Ghế đã đặt</span>
                        <span class="flex items-center gap-1.5"><span class="w-4 h-4 rounded bg-[#64748b]"></span> Bảo trì / Khóa</span>
                    </div>
                </div>
            `;
        }

        function applyAdminSeatTool(room, code) {
            if (state.adminSeatTool === 'maintenance') {
                if (!state.maintenanceSeatsByRoom[room]) state.maintenanceSeatsByRoom[room] = [];
                const arr = state.maintenanceSeatsByRoom[room];
                const idx = arr.indexOf(code);
                if (idx > -1) arr.splice(idx, 1); else arr.push(code);
            } else {
                if (!state.customSeatTypesByRoom[room]) state.customSeatTypesByRoom[room] = {};
                state.customSeatTypesByRoom[room][code] = state.adminSeatTool;
            }
            saveState(); renderApp();
        }

        function renderAdminTickets() {
            const canEdit = hasPermission('tickets', 'edit');
            const canDelete = hasPermission('tickets', 'delete');
            const q = state.adminTicketSearch.toLowerCase();
            const list = state.tickets.filter(t => t.id.toLowerCase().includes(q) || t.movieTitle.toLowerCase().includes(q) || t.customer.toLowerCase().includes(q));
            return `
                <div class="bg-[#3b302c] rounded-2xl p-6 border border-white/10 shadow-2xl space-y-5">
                    <div class="flex flex-wrap items-center justify-between gap-4">
                        <h1 class="text-xl font-extrabold">Quản lý thông tin vé đã bán (${list.length})</h1>
                        <input type="text" value="${state.adminTicketSearch}" oninput="state.adminTicketSearch=this.value; renderApp();" placeholder="Tìm mã vé, khách, phim..."
                            class="bg-[#2c221e] text-white border border-white/15 rounded-xl px-4 py-2 text-xs w-64">
                    </div>
                    <div class="overflow-x-auto">
                        <table class="w-full text-xs sm:text-sm text-left min-w-[850px]">
                            <thead>
                                <tr class="border-b border-white/15 text-gray-300">
                                    <th class="pb-3">Mã vé</th><th class="pb-3">Khách hàng</th><th class="pb-3">Phim</th><th class="pb-3">Suất / Phòng</th><th class="pb-3">Ghế</th><th class="pb-3">PTTT</th><th class="pb-3 text-right">Tổng tiền</th><th class="pb-3">Trạng thái</th><th class="pb-3 text-right">Thao tác</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-white/10">
                                ${list.map(t => {
                                    const stCls = t.status === 'Đã Check-in' ? 'bg-emerald-600/30 text-emerald-300' : t.status === 'Đã hủy' ? 'bg-red-600/30 text-red-300' : 'bg-blue-600/30 text-blue-300';
                                    return `
                                        <tr class="hover:bg-white/5">
                                            <td class="py-3 font-mono font-bold text-[#8db0cc] cursor-pointer hover:underline" onclick="openTicketQRModal('${t.id}')">${t.id}</td>
                                            <td class="py-3">${t.customer}</td>
                                            <td class="py-3 font-bold max-w-[180px] truncate">${t.movieTitle}</td>
                                            <td class="py-3 text-xs">${t.time} (${t.date}) • P.${t.room}</td>
                                            <td class="py-3 font-semibold">${t.seats.join(', ')}</td>
                                            <td class="py-3">${t.method}</td>
                                            <td class="py-3 text-right font-bold text-amber-300">${formatVND(t.total)}</td>
                                            <td class="py-3"><span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${stCls}">${t.status}</span></td>
                                            <td class="py-3 text-right space-x-1 whitespace-nowrap">
                                                <button onclick="openTicketQRModal('${t.id}')" class="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-xs">QR</button>
                                                ${t.status === 'Đã thanh toán' ? `<button onclick="${canEdit ? `checkinTicket('${t.id}')` : `showToast('Không có quyền Check-in!','error')`}" class="px-2 py-1 rounded bg-emerald-600/50 hover:bg-emerald-600 text-xs">Check-in</button>` : ''}
                                                ${t.status !== 'Đã hủy' ? `<button onclick="${canDelete ? `cancelTicket('${t.id}')` : `showToast('Chỉ tài khoản Admin mới có quyền hủy vé!','error')`}" class="px-2 py-1 rounded bg-[#E01616]/50 hover:bg-[#E01616] text-xs ${!canDelete?'opacity-40':''}">Hủy</button>` : ''}
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
        }

        function openTicketQRModal(id) {
            const t = state.tickets.find(x => x.id === id);
            if (!t) return;
            openModal(`
                <div class="p-6 text-center">
                    <div class="flex justify-between items-center mb-4">
                        <h3 class="font-extrabold text-lg">Chi tiết vé ${t.id}</h3>
                        <button onclick="closeModal()" class="text-gray-300 hover:text-white font-bold">✕</button>
                    </div>
                    <div class="bg-white p-3 rounded-2xl inline-block mb-4">
                        <img src="${getAssetSrc('Logo/qrcode_438109088_cf13b508a6a126345596cdaf7aa74169.png')}" class="w-40 h-40 object-contain" onerror="applyImgFallback(this,'qr','${t.id}')">
                    </div>
                    <div class="text-sm space-y-1 mb-4">
                        <div class="font-extrabold text-base">${t.movieTitle}</div>
                        <div class="text-gray-300 text-xs">Khách: ${t.customer} • Suất ${t.time} (${t.date}) • Phòng ${t.room}</div>
                        <div class="text-gray-200 text-xs">Ghế: <strong>${t.seats.join(', ')}</strong> • ${formatVND(t.total)}</div>
                    </div>
                    <button onclick="closeModal()" class="px-6 py-2 rounded-full bg-[#2B8CE6] text-white text-sm font-bold">Đóng</button>
                </div>
            `);
        }

        function checkinTicket(id) {
            const t = state.tickets.find(x => x.id === id);
            if (t) { t.status = 'Đã Check-in'; saveState(); showToast(`Đã Check-in vé ${id}!`); renderApp(); }
        }

        function cancelTicket(id) {
            const t = state.tickets.find(x => x.id === id);
            if (!t) return;
            t.status = 'Đã hủy';
            if (t.showtimeId && state.bookedSeatsByShowtime[t.showtimeId]) {
                state.bookedSeatsByShowtime[t.showtimeId] = state.bookedSeatsByShowtime[t.showtimeId].filter(s => !t.seats.includes(s));
            }
            saveState();
            showToast(`Đã hủy vé ${id}, giải phóng ghế và cập nhật Thống kê!`, 'info');
            renderApp();
        }

        // ============================================================
        // 6. WEBSITE KHÁCH HÀNG (ĐỒNG BỘ TRỰC TIẾP VỚI ADMIN)
        // ============================================================
        function handleSearch(q) {
            state.searchQuery = q;
            const dd = document.getElementById('search-results-dropdown');
            if (!dd) return;
            if (q.trim()) { dd.classList.remove('hidden'); dd.innerHTML = renderSearchResults(q); }
            else dd.classList.add('hidden');
        }

        function renderSearchResults(q) {
            const matches = state.movies.filter(m => m.title.toLowerCase().includes(q.trim().toLowerCase()));
            if (!matches.length) return `<div class="p-3 text-xs text-gray-300 text-center">Không tìm thấy phim</div>`;
            return matches.slice(0, 5).map(m => `
                <button onclick="state.searchQuery=''; navigate('detail',{movieId:${m.id},showtimesVisible:false});" class="w-full text-left px-3 py-2 hover:bg-white/10 flex items-center gap-3 border-b border-white/5">
                    <div class="w-8 h-11 shrink-0 rounded overflow-hidden">${renderPosterImg(m,'w-full h-full object-cover')}</div>
                    <div class="min-w-0"><div class="text-xs font-bold truncate">${m.title}</div><div class="text-[11px] text-gray-400 truncate">${m.genre}</div></div>
                </button>
            `).join('');
        }

        function renderHomeView() {
            const b = BANNERS[state.heroIndex % BANNERS.length];
            const nowShowing = state.movies.filter(m => m.status === 'now_showing' && (state.selectedCategory === 'all' || m.category === state.selectedCategory));
            const comingSoon = state.movies.filter(m => m.status === 'coming_soon');
            return `
                <div class="fade-in">
                    <section class="relative w-full h-[300px] sm:h-[420px] overflow-hidden bg-black border-b border-white/10">
                        <img src="${getAssetSrc(b.img)}" class="w-full h-full object-cover" onerror="applyImgFallback(this,'banner','${b.title}','${b.sub}','${b.c1}','${b.c2}')">
                        <div class="absolute inset-0 bg-gradient-to-t from-[#2c221e] via-black/25 to-transparent"></div>
                        <div class="absolute bottom-8 left-6 sm:left-12 z-10 max-w-xl">
                            <h1 class="text-2xl sm:text-4xl font-black drop-shadow">${b.title}</h1>
                            <p class="text-xs sm:text-sm text-gray-200 mt-1.5">${b.sub}</p>
                            <button onclick="navigate('detail',{movieId:${b.movieId},showtimesVisible:true})" class="mt-4 bg-[#E01616] hover:bg-red-700 text-white font-bold text-xs sm:text-sm px-6 py-2.5 rounded-full shadow-lg">Đặt vé ngay</button>
                        </div>
                        <button onclick="state.heroIndex=(state.heroIndex-1+BANNERS.length)%BANNERS.length; renderApp();" class="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 text-white">❮</button>
                        <button onclick="state.heroIndex=(state.heroIndex+1)%BANNERS.length; renderApp();" class="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 text-white">❯</button>
                    </section>
                    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-12">
                        <section>
                            <h2 class="text-lg font-extrabold mb-4">Thể loại phim</h2>
                            <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
                                ${GENRE_CARDS.map(g => `
                                    <button onclick="state.selectedCategory='${g.id}'; renderApp();" class="relative h-24 rounded-2xl overflow-hidden border-2 ${state.selectedCategory===g.id?'border-[#2B8CE6]':'border-white/10'}">
                                        <img src="${getAssetSrc(g.img)}" class="w-full h-full object-cover" onerror="applyImgFallback(this,'genre','${g.label}','CineStar','${g.c1}','${g.c2}')">
                                        <div class="absolute inset-0 bg-black/45 flex items-center justify-center font-extrabold text-sm">${g.label}</div>
                                    </button>
                                `).join('')}
                            </div>
                        </section>
                        <section>
                            <div class="flex justify-between items-center mb-5">
                                <h2 class="text-xl font-extrabold flex items-center gap-2"><span class="w-1.5 h-6 bg-[#E01616] rounded-full"></span>Phim đang chiếu</h2>
                                <button onclick="navigate('schedule')" class="text-sm text-[#CFE2F3] hover:underline">Xem lịch chiếu &gt;</button>
                            </div>
                            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-5">
                                ${nowShowing.map(m => `
                                    <div class="flex flex-col group h-full">
                                        <div class="relative overflow-hidden rounded-xl cursor-pointer border border-white/10" onclick="navigate('detail',{movieId:${m.id},showtimesVisible:false})">
                                            ${renderPosterImg(m,'w-full aspect-[2/3] object-cover group-hover:scale-105 transition')}
                                            <span class="absolute top-2 left-2 bg-[#E01616] text-white text-[10px] font-extrabold px-2 py-0.5 rounded">${m.age}</span>
                                        </div>
                                        <h3 onclick="navigate('detail',{movieId:${m.id},showtimesVisible:false})" class="font-bold text-sm mt-2.5 leading-5 min-h-[2.5rem] line-clamp-2 cursor-pointer group-hover:text-[#CFE2F3]">${m.title}</h3>
                                        <button onclick="navigate('detail',{movieId:${m.id},showtimesVisible:true})" class="mt-auto pt-2 bg-[#E01616] hover:bg-red-700 text-white text-xs font-bold py-2 rounded-full">Đặt vé</button>
                                    </div>
                                `).join('')}
                            </div>
                        </section>
                        <section>
                            <h2 class="text-xl font-extrabold mb-5 flex items-center gap-2"><span class="w-1.5 h-6 bg-[#2B8CE6] rounded-full"></span>Phim sắp chiếu</h2>
                            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-5">
                                ${comingSoon.map(m => `
                                    <div onclick="navigate('detail',{movieId:${m.id},showtimesVisible:false})" class="cursor-pointer group">
                                        <div class="overflow-hidden rounded-xl border border-white/10">${renderPosterImg(m,'w-full aspect-[2/3] object-cover group-hover:scale-105 transition')}</div>
                                        <h3 class="font-bold text-sm mt-2">${m.title}</h3>
                                        <p class="text-xs text-gray-400">Khởi chiếu: ${m.releaseDate}</p>
                                    </div>
                                `).join('')}
                            </div>
                        </section>
                    </div>
                </div>
            `;
        }

        function renderScheduleView() {
            const activeShows = state.showtimes.filter(s => s.date === state.selectedDate && s.status !== 'Đã hủy');
            const nowShowing = state.movies.filter(m => m.status === 'now_showing');
            return `
                <div class="max-w-6xl mx-auto px-4 sm:px-6 py-8 fade-in">
                    <h1 class="text-2xl sm:text-3xl font-extrabold text-center mb-6">Danh sách phim đang chiếu</h1>
                    <div class="flex flex-wrap justify-center gap-2.5 mb-8">
                        ${AVAILABLE_DATES.slice(0, 5).map(d => `
                            <button onclick="state.selectedDate='${d}'; renderApp();"
                                class="px-3.5 py-1.5 rounded-lg text-sm font-bold transition ${d===state.selectedDate?'bg-[#2B8CE6] text-white':'bg-[#CFE2F3] text-[#1A2B49] hover:bg-white'}">${d}</button>
                        `).join('')}
                    </div>
                    <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        ${nowShowing.map(m => {
                            const mShows = activeShows.filter(s => s.movieId === m.id);
                            return `
                                <div class="bg-[#6b625f] rounded-[18px] p-4 flex flex-col sm:flex-row gap-4 shadow-lg border border-white/10">
                                    <div class="w-36 shrink-0 self-center sm:self-start cursor-pointer" onclick="navigate('detail',{movieId:${m.id},showtimesVisible:false})">${renderPosterImg(m)}</div>
                                    <div class="flex-1 flex flex-col justify-between">
                                        <div class="space-y-1">
                                            <div class="text-xs text-gray-200">${m.genre} • ${m.duration}</div>
                                            <h3 class="font-extrabold text-base">${m.title}</h3>
                                            <div class="text-xs text-gray-200">Xuất xứ: ${m.country} • KC: ${m.releaseDate}</div>
                                            <div class="text-xs text-red-300 font-medium">${m.ageWarning}</div>
                                        </div>
                                        <div class="mt-3 pt-2 border-t border-white/15">
                                            <div class="text-xs font-bold mb-2">Lịch chiếu:</div>
                                            <div class="flex flex-wrap gap-1.5">
                                                ${mShows.length ? mShows.map(s => `
                                                    <button onclick="openCustomerSeats('${s.id}')" class="bg-[#CFE2F3] hover:bg-[#2B8CE6] text-[#1A2B49] hover:text-white text-xs font-bold px-2.5 py-1 rounded-md transition">${s.startTime}</button>
                                                `).join('') : '<span class="text-xs text-gray-300 italic">Chưa có suất chiếu ngày này</span>'}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            `;
        }

        function openCustomerSeats(showtimeId) {
            const st = state.showtimes.find(s => s.id === showtimeId);
            if (!st) return;
            state.selectedShowtimeId = st.id;
            state.selectedMovieId = st.movieId;
            state.selectedDate = st.date;
            state.selectedShowtime = st.startTime;
            state.selectedSeats = [];
            if (!isUserSession()) {
                state.returnAfterLogin = 'seats';
                state.authTab = 'login';
                showToast('Vui lòng đăng nhập trước khi chọn ghế và đặt vé.', 'info');
                navigate('login');
                return;
            }
            navigate('seats');
        }

        function openTrailerModal(movieId) {
            const m = state.movies.find(x => x.id === movieId) || state.movies[1];
            openModal(`
                <div class="p-6">
                    <div class="flex items-center justify-between mb-4">
                        <h3 class="text-lg font-extrabold">Trailer chính thức: ${m.shortTitle}</h3>
                        <button onclick="closeModal()" class="text-gray-300 hover:text-white font-bold">✕</button>
                    </div>
                    <div class="aspect-video rounded-xl bg-black/80 border border-white/15 flex flex-col items-center justify-center text-center p-6 space-y-3">
                        <div class="w-16 h-16 rounded-full bg-[#2B8CE6] flex items-center justify-center text-2xl shadow-lg">▶</div>
                        <div class="font-bold text-base">${m.title} (${m.format})</div>
                        <p class="text-xs text-gray-300 max-w-md">${m.description}</p>
                        <span class="text-[11px] text-amber-300">Thời lượng phim: ${m.duration} • Khởi chiếu: ${m.releaseDate}</span>
                    </div>
                </div>
            `);
        }

        function renderDetailView() {
            const m = state.movies.find(x => x.id === state.selectedMovieId) || state.movies[1];
            const mShows = state.showtimes.filter(s => s.movieId === m.id && s.date === state.selectedDate && s.status !== 'Đã hủy');
            return `
                <div class="fade-in">
                    <section class="relative w-full overflow-hidden">
                        <div class="absolute inset-0">${renderPosterImg(m,'w-full h-full object-cover scale-110 blur-md opacity-30')}<div class="absolute inset-0 bg-[#2c221e]/75"></div></div>
                        <div class="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 py-9 flex flex-col md:flex-row gap-8">
                            <div class="w-56 shrink-0 mx-auto md:mx-0">${renderPosterImg(m,'w-full aspect-[2/3] object-cover rounded-xl shadow-2xl')}</div>
                            <div class="flex-1 space-y-2 text-sm">
                                <h1 class="text-2xl sm:text-3xl font-extrabold">${m.title} | ${m.format}</h1>
                                <p class="text-gray-200 text-xs">${m.genre} • ${m.country} • ${m.duration}</p>
                                <p class="text-gray-200 text-xs">Đạo diễn: ${m.director} | Diễn viên: ${m.cast}</p>
                                <p class="text-gray-200 text-xs">Khởi chiếu: ${m.releaseDate}</p>
                                <p class="text-gray-100 leading-relaxed pt-2">${m.description}</p>
                                <button onclick="openTrailerModal(${m.id})" class="mt-3 bg-[#2B8CE6] hover:bg-blue-600 text-white font-semibold px-5 py-2 rounded-full">▷ Xem trailer</button>
                            </div>
                        </div>
                    </section>
                    <section class="max-w-5xl mx-auto px-4 sm:px-6 py-8">
                        <div class="flex flex-wrap items-center gap-3 mb-5">
                            <span class="text-lg font-extrabold">Lịch chiếu:</span>
                            ${AVAILABLE_DATES.slice(0, 4).map(d => `
                                <button onclick="state.selectedDate='${d}'; state.showtimesVisibleInDetail=true; renderApp();"
                                    class="px-4 py-1.5 rounded-lg text-sm font-bold ${d===state.selectedDate?'bg-[#2B8CE6] text-white':'bg-[#CFE2F3] text-[#1A2B49]'}">${d}</button>
                            `).join('')}
                        </div>
                        <div class="flex flex-wrap gap-3">
                            ${mShows.length ? mShows.map(s => `
                                <button onclick="openCustomerSeats('${s.id}')" class="bg-[#CFE2F3] hover:bg-[#2B8CE6] text-[#1A2B49] hover:text-white font-bold text-sm px-4 py-2 rounded-lg transition">${s.startTime} (P.${s.room})</button>
                            `).join('') : '<p class="text-sm text-gray-400">Chưa có suất chiếu cho ngày này. Hãy chọn ngày khác!</p>'}
                        </div>
                    </section>
                </div>
            `;
        }

        function renderSeatsView() {
            const st = state.showtimes.find(s => s.id === state.selectedShowtimeId) || state.showtimes[0];
            const m = state.movies.find(x => x.id === st.movieId) || state.movies[1];
            const booked = getBookedSeatsForShowtime(st.id);
            const maint = state.maintenanceSeatsByRoom[st.room] || [];
            const rows18 = ['A','B','C','D','E','F','G','H','I','J','K'];
            const total = state.selectedSeats.reduce((s, c) => s + getSeatTypeAndPrice(c, st.date, st.startTime, st.room).price, 0);

            function seatBtn(code) {
                const isBooked = booked.includes(code) || maint.includes(code);
                const isSel = state.selectedSeats.includes(code);
                const info = getSeatTypeAndPrice(code, st.date, st.startTime, st.room);
                let cls = info.key === 'sweetbox' ? 'bg-[#f472b6] text-gray-900' : info.key === 'vip' ? 'bg-[#fef08a] text-gray-900' : 'bg-[#a9d1f7] text-gray-900';
                if (isBooked) cls = 'bg-[#ef4444] text-white cursor-not-allowed';
                else if (isSel) cls = 'bg-[#2CC959] text-white font-bold ring-2 ring-white';
                return `<button ${isBooked?'disabled':`onclick="toggleCustomerSeat('${code}')"`} class="seat-btn w-7 h-7 sm:w-8 sm:h-8 rounded-md text-[10px] font-semibold ${cls}">${code}</button>`;
            }

            return `
                <div class="max-w-5xl mx-auto px-4 sm:px-6 py-8 fade-in">
                    <div class="text-sm font-bold mb-3">${m.title} • Ngày ${st.date} • Giờ chiếu: <span class="text-amber-300">${st.startTime}</span></div>
                    <div class="max-w-3xl mx-auto mb-6 text-center">
                        <img src="${getAssetSrc('Logo/screen.png')}" class="w-full h-14 object-fill cinema-screen-glow" onerror="applyImgFallback(this,'screen')">
                        <div class="font-extrabold text-lg mt-2">Phòng chiếu số ${st.room}</div>
                    </div>
                    <div class="overflow-x-auto pb-4">
                        <div class="min-w-[630px] max-w-3xl mx-auto flex flex-col items-center gap-1.5">
                            ${rows18.map(r => `<div class="flex gap-1">${Array.from({length:18},(_,i)=>18-i).map(c => seatBtn(`${r}${c}`)).join('')}</div>`).join('')}
                            <div class="flex gap-1 mt-1">${Array.from({length:16},(_,i)=>16-i).map(c => seatBtn(`L${c}`)).join('')}</div>
                        </div>
                    </div>
                    <div class="flex flex-wrap justify-center gap-5 text-xs text-gray-200 mt-4">
                        <span class="flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-[#2CC959]"></span> Ghế đang chọn</span>
                        <span class="flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-[#ef4444]"></span> Ghế đã đặt / Bảo trì</span>
                        <span class="flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-[#a9d1f7]"></span> Ghế thường</span>
                        <span class="flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-[#fef08a]"></span> Ghế VIP</span>
                        <span class="flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-[#f472b6]"></span> Sweetbox</span>
                    </div>
                    <div class="max-w-3xl mx-auto mt-7 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                        <div class="text-sm">
                            <div>Ghế đã chọn: <strong>${state.selectedSeats.length ? state.selectedSeats.join(', ') : 'Chưa chọn'}</strong></div>
                            <div>Tổng tiền: <strong class="text-amber-300 text-base">${formatVND(total)}</strong></div>
                        </div>
                        <button onclick="proceedToPayment()"
                            class="bg-[#E01616] hover:bg-red-700 text-white font-bold px-8 py-2.5 rounded-full shadow-lg">Thanh toán</button>
                    </div>
                </div>
            `;
        }

        function toggleCustomerSeat(code) {
            const idx = state.selectedSeats.indexOf(code);
            if (idx > -1) state.selectedSeats.splice(idx, 1); else state.selectedSeats.push(code);
            renderApp();
        }

        async function proceedToPayment() {
            if (!isUserSession()) {
                state.returnAfterLogin = 'seats';
                navigate('login');
                showToast('Vui lòng đăng nhập tài khoản Khách hàng để tiếp tục đặt vé!', 'info');
                return;
            }
            if (!state.selectedSeats.length) {
                showToast('Vui lòng chọn ít nhất một ghế!', 'error');
                return;
            }
            const st = state.showtimes.find(s => s.id === state.selectedShowtimeId);
            if (!st || st.status === 'Đã hủy') {
                showToast('Suất chiếu không còn khả dụng. Vui lòng chọn suất khác.', 'error');
                return;
            }
            const booked = getBookedSeatsForShowtime(st.id);
            const unavailable = state.selectedSeats.filter(code => booked.includes(code) || (state.maintenanceSeatsByRoom[st.room] || []).includes(code));
            if (unavailable.length) {
                state.selectedSeats = state.selectedSeats.filter(code => !unavailable.includes(code));
                renderApp();
                showToast(`Ghế ${unavailable.join(', ')} không còn trống. Vui lòng chọn lại.`, 'error');
                return;
            }
            const total = state.selectedSeats.reduce((sum, code) => sum + getSeatTypeAndPrice(code, st.date, st.startTime, st.room).price, 0);
            const m = state.movies.find(x => x.id === st.movieId);
            const orderId = `DH-${Date.now()}`;
            const order = {
                id: orderId, showtimeId: st.id, movieId: m.id, movieTitle: m.title,
                date: st.date, time: st.startTime, room: st.room, seats: [...state.selectedSeats],
                total, method: state.paymentMethod, channel: 'Online', customer: state.currentSession.name,
                customerId: state.currentSession.id, status: 'Chờ thanh toán', paymentStatus: 'Chưa thanh toán',
                expiresAt: Date.now() + 5 * 60 * 1000
            };
            try {
                await CINESTAR_API.request('/reservations', {
                    method: 'POST',
                    body: JSON.stringify({ order, showtime: st })
                });
                await CINESTAR_API.refreshSeats();
            } catch (error) {
                showToast(error.message || 'Không thể giữ ghế trên máy chủ. Vui lòng tải lại sơ đồ ghế.', 'error');
                await CINESTAR_API.refreshSeats().catch(() => {});
                renderApp();
                return;
            }
            state.tickets.unshift(order);
            state.pendingOrderId = orderId;
            state.selectedTicketId = orderId;
            saveState();
            navigate('payment');
        }

        function renderPaymentView() {
            const pending = state.tickets.find(t => t.id === state.pendingOrderId && t.status === 'Chờ thanh toán');
            const st = state.showtimes.find(s => s.id === (pending?.showtimeId || state.selectedShowtimeId)) || state.showtimes[0];
            const m = state.movies.find(x => x.id === st.movieId) || state.movies[1];
            const paymentSeats = pending?.seats || state.selectedSeats;
            const total = pending?.total ?? paymentSeats.reduce((sum, c) => sum + getSeatTypeAndPrice(c, st.date, st.startTime, st.room).price, 0);
            const methods = [
                { id: 'VietQR', file: 'Logo/vietqr.png', fb: 'vietqr' },
                { id: 'VNPAY', file: 'Logo/vnpay.svg', fb: 'vnpay' },
                { id: 'Momo', file: 'Logo/momo3.png', fb: 'momo' }
            ];
            return `
                <div class="max-w-5xl mx-auto px-4 sm:px-6 py-10 fade-in grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    <div class="lg:col-span-7 space-y-6">
                        <div class="bg-[#6b625f] rounded-[18px] p-6 border border-white/10 shadow-xl">
                            <h2 class="text-lg font-extrabold mb-4">Thông tin phim</h2>
                            <div class="grid grid-cols-2 gap-4 text-sm">
                                <div><div class="text-xs text-gray-300">Phim</div><div class="font-bold">${m.title}</div></div>
                                <div><div class="text-xs text-gray-300">Ghế</div><div class="font-bold">${paymentSeats.join(', ') || '--'}</div></div>
                                <div><div class="text-xs text-gray-300">Ngày giờ chiếu</div><div class="font-bold"><span class="text-amber-300">${st.startTime}</span> – ${st.date}</div></div>
                                <div><div class="text-xs text-gray-300">Phòng chiếu</div><div class="font-bold">${st.room}</div></div>
                                <div><div class="text-xs text-gray-300">Định dạng</div><div class="font-bold">${st.format}</div></div>
                            </div>
                        </div>

                        <div class="bg-[#6b625f] rounded-[18px] p-6 border border-white/10 shadow-xl">
                            <h2 class="text-lg font-extrabold mb-4">Thông tin thanh toán</h2>
                            <table class="w-full text-sm text-left">
                                <thead>
                                    <tr class="border-b border-white/25 text-gray-200 text-xs">
                                        <th class="pb-2">Danh mục</th>
                                        <th class="pb-2">Số lượng</th>
                                        <th class="pb-2 text-right">Tổng tiền</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr>
                                        <td class="pt-3 font-medium">Ghế ${paymentSeats.join(', ')}</td>
                                        <td class="pt-3">${String(paymentSeats.length).padStart(2, '0')}</td>
                                        <td class="pt-3 text-right font-bold">${formatVND(total)}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div class="lg:col-span-5 bg-[#6b625f] rounded-[18px] p-6 border border-white/10 shadow-xl space-y-5">
                        <h2 class="text-lg font-extrabold">Phương thức thanh toán</h2>
                        ${pending ? `<div class="rounded-lg bg-amber-500/15 border border-amber-300/30 p-3 text-xs text-amber-100">Ghế ${pending.seats.join(', ')} đang được giữ cho đơn <b>${pending.id}</b>. Thời hạn giữ ghế: <b>${Math.max(0,Math.ceil(((pending.expiresAt||Date.now())-Date.now())/60000))} phút</b>. Nếu hết thời gian mà chưa thanh toán, ghế sẽ tự động được mở lại.</div>` : ''}
                        <div class="space-y-3">
                            ${methods.map(pm => `
                                <label onclick="state.paymentMethod='${pm.id}'; renderApp();"
                                    class="flex items-center justify-between px-4 py-2.5 rounded-xl border cursor-pointer transition ${state.paymentMethod===pm.id ? 'border-white bg-white/15' : 'border-white/25 hover:bg-white/5'}">
                                    <div class="flex items-center gap-3">
                                        <img src="${getAssetSrc(pm.file)}" alt="${pm.id}" class="h-7 w-16 object-contain bg-white rounded px-1" onerror="applyImgFallback(this,'${pm.fb}')">
                                        <span class="font-semibold text-sm">${pm.id}</span>
                                    </div>
                                    <span class="w-5 h-5 rounded-full border-2 border-white flex items-center justify-center">
                                        ${state.paymentMethod===pm.id ? '<span class="w-2.5 h-2.5 rounded-full bg-white"></span>' : ''}
                                    </span>
                                </label>
                            `).join('')}
                        </div>

                        <div class="space-y-1.5 text-sm pt-2 border-t border-white/20">
                            <div class="flex justify-between text-gray-200"><span>Thanh toán:</span><span>${formatVND(total)}</span></div>
                            <div class="flex justify-between text-gray-200"><span>Phí:</span><span>0đ</span></div>
                            <div class="flex justify-between font-extrabold text-base pt-2 border-t border-white/20"><span>Tổng cộng:</span><span class="text-amber-300">${formatVND(total)}</span></div>
                        </div>

                        <label class="flex items-start gap-2.5 text-xs text-gray-200 cursor-pointer">
                            <input type="checkbox" ${state.paymentConfirmed ? 'checked' : ''} onchange="state.paymentConfirmed=this.checked;" class="mt-0.5 accent-[#e61919] w-4 h-4">
                            <span>Tôi xác nhận các thông tin đã chính xác và đồng ý với các điều khoản &amp; chính sách</span>
                        </label>

                        <div class="flex items-center justify-between gap-3 pt-2">
                            <button onclick="cancelPendingOrder(); navigate('seats')" class="bg-white hover:bg-gray-100 text-gray-800 font-bold text-sm px-6 py-2.5 rounded-full transition">Quay lại</button>
                            <button onclick="openPaymentQRModal(${total})" class="bg-[#e61919] hover:bg-red-700 text-white font-bold text-sm px-7 py-2.5 rounded-full shadow-lg transition">Thanh toán</button>
                        </div>
                    </div>
                </div>
            `;
        }

        function openPaymentQRModal(total) {
            const pendingOrder = state.tickets.find(t => t.id === state.pendingOrderId && t.status === 'Chờ thanh toán');
            if (!pendingOrder) {
                showToast('Bạn cần tạo đơn đặt vé trước khi thanh toán.', 'error');
                navigate('seats');
                return;
            }
            if (!state.selectedSeats.length && !pendingOrder.seats.length) {
                showToast('Chưa có ghế nào được chọn!', 'error');
                return;
            }
            if (!state.paymentConfirmed) {
                showToast('Vui lòng đồng ý với các điều khoản & chính sách trước khi thanh toán!', 'error');
                return;
            }
            const activeOrder = state.tickets.find(t => t.id === state.pendingOrderId && t.status === 'Chờ thanh toán');
            let secondsLeft = activeOrder?.expiresAt ? Math.max(0, Math.ceil((activeOrder.expiresAt - Date.now()) / 1000)) : 300;
            openModal(`
                <div class="p-6 text-center space-y-4">
                    <div class="flex justify-between items-center">
                        <h3 class="text-lg font-extrabold">Quét mã ${state.paymentMethod} để thanh toán</h3>
                        <button onclick="closeModal()" class="text-gray-300 hover:text-white font-bold">✕</button>
                    </div>
                    <div class="bg-white p-3.5 rounded-2xl inline-block shadow-lg">
                        <img src="${getAssetSrc('Logo/qrcode_438109088_cf13b508a6a126345596cdaf7aa74169.png')}" class="w-44 h-44 object-contain" onerror="applyImgFallback(this,'qr','PAY-${total}')">
                    </div>
                    <div class="text-sm">
                        <div>Số tiền cần thanh toán: <strong class="text-amber-300 text-lg">${formatVND(total)}</strong></div>
                        <div class="text-xs text-gray-300 mt-1">Thời gian giữ ghế còn lại: <strong id="qr-timer" class="text-emerald-300 font-mono">05:00</strong></div>
                    </div>
                    <div class="flex justify-center gap-3 pt-2">
                        <button onclick="closeModal()" class="px-5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold">Đóng</button>
                        <button onclick="failCustomerPayment()" class="px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold">Thanh toán thất bại</button>
                        <button onclick="confirmCustomerPayment(${total})" class="px-6 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow">Xác nhận thanh toán thành công ✓</button>
                    </div>
                </div>
            `);
            if (qrCountdownInterval) clearInterval(qrCountdownInterval);
            qrCountdownInterval = setInterval(() => {
                secondsLeft--;
                const el = document.getElementById('qr-timer');
                if (!el) { clearInterval(qrCountdownInterval); return; }
                const m = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
                const s = String(secondsLeft % 60).padStart(2, '0');
                el.textContent = `${m}:${s}`;
                if (secondsLeft <= 0) {
                    clearInterval(qrCountdownInterval);
                    const pending = state.tickets.find(t => t.id === state.pendingOrderId);
                    if (pending && pending.status === 'Chờ thanh toán') { pending.status = 'Đã hủy'; pending.paymentStatus = 'Hết thời gian thanh toán'; }
                    state.pendingOrderId = null;
                    saveState();
                    closeModal();
                    showToast('Hết thời gian giữ ghế. Đơn đặt vé đã hết hạn, vui lòng đặt lại!', 'error');
                }
            }, 1000);
        }

        async function confirmCustomerPayment(total) {
            if (!isUserSession()) {
                closeModal();
                state.returnAfterLogin = 'payment';
                navigate('login');
                showToast('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.', 'error');
                return;
            }
            const order = state.tickets.find(t => t.id === state.pendingOrderId && t.status === 'Chờ thanh toán');
            if (!order) {
                closeModal();
                showToast('Không tìm thấy đơn chờ thanh toán. Vui lòng thực hiện đặt vé lại.', 'error');
                navigate('seats');
                return;
            }
            if (order.expiresAt && order.expiresAt < Date.now()) {
                order.status = 'Đã hủy';
                order.paymentStatus = 'Hết thời gian thanh toán';
                state.pendingOrderId = null;
                saveState();
                closeModal();
                showToast('Đơn đặt vé đã hết thời gian giữ ghế. Vui lòng đặt lại.', 'error');
                navigate('seats');
                return;
            }
            const booked = getBookedSeatsForShowtime(order.showtimeId, order.id);
            const unavailable = order.seats.filter(code => booked.includes(code) || (state.maintenanceSeatsByRoom[order.room] || []).includes(code));
            if (unavailable.length) {
                order.status = 'Đã hủy';
                order.paymentStatus = 'Ghế không còn khả dụng';
                state.pendingOrderId = null;
                saveState();
                closeModal();
                showToast(`Ghế ${unavailable.join(', ')} không còn trống. Vui lòng đặt lại.`, 'error');
                navigate('seats');
                return;
            }
            try {
                await CINESTAR_API.request(`/reservations/${encodeURIComponent(order.id)}/pay`, {
                    method: 'POST',
                    body: JSON.stringify({ method: state.paymentMethod, total })
                });
                await CINESTAR_API.refreshSeats();
            } catch (error) {
                showToast(error.message || 'Chưa thể xác nhận thanh toán trên máy chủ. Vui lòng thử lại.', 'error');
                return;
            }
            order.status = 'Đã thanh toán';
            order.paymentStatus = 'Thành công';
            order.method = state.paymentMethod;
            order.transactionId = `GD-${Date.now()}`;
            order.total = total;
            order.paidAt = new Date().toISOString();
            order.expiresAt = null;
            order.ticketCode = `QR-${order.id}`;
            order.customer = state.currentSession.name;
            order.customerId = state.currentSession.id;
            order.channel = 'Online';
            order.seats.forEach(code => { if (!booked.includes(code)) booked.push(code); });
            state.bookedSeatsByShowtime[order.showtimeId] = [...new Set([...(state.bookedSeatsByShowtime[order.showtimeId] || []), ...order.seats])];
            state.selectedTicketId = order.id;
            state.selectedSeats = [];
            state.pendingOrderId = null;
            saveState();
            closeModal();
            showToast(`Thanh toán thành công! Vé điện tử đã được phát hành. Mã đơn: ${order.id}`);
            navigate('tickets');
        }

        function failCustomerPayment() {
            const order = state.tickets.find(t => t.id === state.pendingOrderId && t.status === 'Chờ thanh toán');
            if (order) order.paymentStatus = 'Thất bại';
            saveState();
            closeModal();
            showToast('Thanh toán thất bại. Đơn vẫn ở trạng thái chờ thanh toán, bạn có thể thử lại.', 'error');
        }

        function renderPricesView() {
            return `
                <div class="max-w-5xl mx-auto px-4 sm:px-6 py-10 fade-in space-y-8">
                    <div class="overflow-x-auto rounded-2xl shadow-2xl border border-white/15">
                        <table class="w-full text-center text-xs sm:text-sm min-w-[680px] border-collapse">
                            <thead>
                                <tr class="bg-[#cfe2f3] text-[#1A2B49] font-extrabold">
                                    <th class="p-3.5 border border-white">Giá vé 2D</th>
                                    <th colspan="3" class="p-3.5 border border-white">Từ thứ 2 - thứ 6</th>
                                    <th colspan="3" class="p-3.5 border border-white">Thứ 7, CN, Ngày Lễ</th>
                                </tr>
                                <tr class="bg-[#e8f0fe] text-[#1A2B49] font-bold">
                                    <th class="p-2.5 border border-white">Khung giờ</th>
                                    <th class="p-2.5 border border-white text-blue-700">Ghế thường</th>
                                    <th class="p-2.5 border border-white text-amber-600">Ghế VIP</th>
                                    <th class="p-2.5 border border-white text-red-600">Ghế đôi</th>
                                    <th class="p-2.5 border border-white text-blue-700">Ghế thường</th>
                                    <th class="p-2.5 border border-white text-amber-600">Ghế VIP</th>
                                    <th class="p-2.5 border border-white text-red-600">Ghế đôi</th>
                                </tr>
                            </thead>
                            <tbody class="font-bold">
                                <tr class="bg-[#d9e8fb] text-[#1A2B49]">
                                    <td class="p-3 border border-white">Trước 12:00</td>
                                    <td class="p-3 border border-white text-blue-700">55.000</td>
                                    <td class="p-3 border border-white text-amber-600">65.000</td>
                                    <td class="p-3 border border-white text-red-600">140.000</td>
                                    <td class="p-3 border border-white text-blue-700">70.000</td>
                                    <td class="p-3 border border-white text-amber-600">80.000</td>
                                    <td class="p-3 border border-white text-red-600">170.000</td>
                                </tr>
                                <tr class="bg-[#e8f0fe] text-[#1A2B49]">
                                    <td class="p-3 border border-white">Từ 12:00 - 18:00</td>
                                    <td class="p-3 border border-white text-blue-700">70.000</td>
                                    <td class="p-3 border border-white text-amber-600">75.000</td>
                                    <td class="p-3 border border-white text-red-600">160.000</td>
                                    <td class="p-3 border border-white text-blue-700">80.000</td>
                                    <td class="p-3 border border-white text-amber-600">85.000</td>
                                    <td class="p-3 border border-white text-red-600">180.000</td>
                                </tr>
                                <tr class="bg-[#d9e8fb] text-[#1A2B49]">
                                    <td class="p-3 border border-white">Sau 18:00</td>
                                    <td class="p-3 border border-white text-blue-700">80.000</td>
                                    <td class="p-3 border border-white text-amber-600">85.000</td>
                                    <td class="p-3 border border-white text-red-600">180.000</td>
                                    <td class="p-3 border border-white text-blue-700">90.000</td>
                                    <td class="p-3 border border-white text-amber-600">95.000</td>
                                    <td class="p-3 border border-white text-red-600">200.000</td>
                                </tr>
                                <tr class="bg-[#fff2cc] text-[#7f4f24]">
                                    <td class="p-3 border border-white">Trẻ em, Người cao tuổi, Người có công với Cách mạng</td>
                                    <td colspan="6" class="p-3 border border-white">GIẢM GIÁ 20%</td>
                                </tr>
                                <tr class="bg-[#f4cccc] text-[#991b1b]">
                                    <td class="p-3 border border-white">Người khuyết tật</td>
                                    <td colspan="6" class="p-3 border border-white">GIẢM GIÁ 50%</td>
                                </tr>
                                <tr class="bg-[#a4c2f4] text-[#1A2B49]">
                                    <td class="p-3 border border-white">Người khuyết tật đặc biệt nặng, Trẻ em dưới 0.7m</td>
                                    <td colspan="6" class="p-3 border border-white">GIẢM GIÁ 100%</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div class="text-xs sm:text-sm text-gray-200 space-y-3 leading-relaxed bg-[#382c29]/70 p-6 rounded-2xl border border-white/10">
                        <p class="font-bold text-white">* Giá vé đối với các đối tượng khán giả ưu tiên (khi trực tiếp sử dụng dịch vụ xem phim tại rạp chiếu phim):</p>
                        <ul class="list-disc pl-5 space-y-1">
                            <li>Giảm 20% giá vé theo quy định đối với: Trẻ em (người dưới 16 tuổi), người cao tuổi (công dân Việt Nam từ đủ 60 tuổi trở lên), người có công với cách mạng, người có hoàn cảnh đặc biệt khó khăn.</li>
                            <li>Giảm 50% giá vé theo quy định đối với: Người khuyết tật nặng.</li>
                            <li>Giảm giá vé 100% đối với: Người khuyết tật đặc biệt nặng, trẻ em dưới 0.7m đi kèm với người lớn.</li>
                        </ul>
                        <p class="font-bold italic text-white pt-2">Điều kiện:</p>
                        <ul class="list-disc pl-5 space-y-1">
                            <li>Chỉ áp dụng khi mua vé tại quầy (không áp dụng khi mua online).</li>
                            <li>Các đối tượng khán giả trên phải xuất trình giấy tờ chứng minh khi mua vé xem phim và trước khi vào phòng chiếu (CCCD, Giấy xác nhận ưu đãi, Giấy xác nhận khuyết tật...).</li>
                        </ul>
                        <p class="pt-2">* Khán giả nghiêm túc thực hiện xem phim đúng độ tuổi theo phân loại phim: P, K, T13, T16, T18, C.</p>
                        <p>* Không bán vé cho trẻ em dưới 13 tuổi đối với các suất chiếu phim kết thúc sau 22h00 và không bán vé cho trẻ em dưới 16 tuổi đối với các suất chiếu phim kết thúc sau 23h00.</p>
                        <p class="font-semibold text-amber-200 pt-1">ĐỀ NGHỊ QUÝ KHÁN GIẢ LƯU Ý KHI MUA VÉ XEM PHIM (ĐẶC BIỆT KHI MUA VÉ ONLINE). CINESTAR KHÔNG HOÀN TIỀN HOẶC ĐỔI VÉ ĐÃ THANH TOÁN THÀNH CÔNG KHI MUA VÉ ONLINE VÀ VÉ MUA SAI QUY ĐỊNH TẠI QUẦY VÉ.</p>
                    </div>
                </div>
            `;
        }

        function renderPromotionsView() {
            const promos = [
                { badge: 'HOT', title: 'THỨ 3 VUI VẺ — ĐỒNG GIÁ 55.000Đ', desc: 'Áp dụng cho mọi suất chiếu 2D ghế thường vào các ngày Thứ 3 hàng tuần tại CineStar.', code: 'CINESTAR55' },
                { badge: 'COMBO', title: 'COMBO BẮP NƯỚC CẶP ĐÔI GIẢM 30%', desc: 'Tặng kèm 02 nước ngọt cỡ lớn và 01 bắp phô mai khi đặt từ 02 vé Sweetbox trở lên.', code: 'SWEET30' },
                { badge: 'U22', title: 'ƯU ĐÃI HỌC SINH - SINH VIÊN', desc: 'Xuất trình thẻ HSSV tại quầy để nhận ngay giá vé ưu đãi chỉ từ 50.000đ tất cả các ngày.', code: 'U22STAR' }
            ];
            return `
                <div class="max-w-5xl mx-auto px-4 sm:px-6 py-10 fade-in">
                    <h1 class="text-2xl sm:text-3xl font-extrabold text-center mb-8">Khuyến mãi &amp; Ưu đãi CineStar</h1>
                    <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
                        ${promos.map(p => `
                            <div class="bg-[#6b605c] rounded-2xl p-6 border border-white/10 shadow-xl flex flex-col justify-between space-y-4">
                                <div>
                                    <span class="inline-block bg-[#e61919] text-white text-[11px] font-extrabold px-2.5 py-0.5 rounded-full mb-3">${p.badge}</span>
                                    <h3 class="font-extrabold text-base mb-2">${p.title}</h3>
                                    <p class="text-xs text-gray-200 leading-relaxed">${p.desc}</p>
                                </div>
                                <div class="pt-3 border-t border-white/15 flex items-center justify-between">
                                    <span class="font-mono text-xs font-bold text-amber-300">Mã: ${p.code}</span>
                                    <button onclick="showToast('Đã lưu mã ưu đãi ${p.code}!');" class="bg-[#2B8CE6] hover:bg-blue-600 text-white text-xs font-bold px-3.5 py-1.5 rounded-full">Lưu mã</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        }

        function renderProfileView() {
            const u = state.currentSession;
            return `
                <div class="max-w-4xl mx-auto px-4 sm:px-6 py-12 fade-in">
                    <h1 class="text-2xl font-extrabold text-center mb-8">Thông tin cá nhân</h1>
                    <form onsubmit="event.preventDefault(); updateUserProfile();" class="bg-[#6b605c] rounded-[18px] p-6 sm:p-8 shadow-xl grid grid-cols-1 sm:grid-cols-2 gap-5">
                        <div><label class="block text-xs font-bold mb-1.5">Họ tên</label><input id="pf-name" value="${u.name}" class="w-full bg-[#EFEFF4] text-gray-800 rounded-full px-4 py-2 text-sm"></div>
                        <div><label class="block text-xs font-bold mb-1.5">Email</label><input id="pf-email" value="${u.username}" disabled class="w-full bg-gray-300 text-gray-600 rounded-full px-4 py-2 text-sm"></div>
                        <div><label class="block text-xs font-bold mb-1.5">Số điện thoại</label><input id="pf-phone" value="${u.phone || ''}" class="w-full bg-[#EFEFF4] text-gray-800 rounded-full px-4 py-2 text-sm"></div>
                        <div class="flex items-end justify-end">
                            <button type="submit" class="bg-[#e61919] hover:bg-red-700 text-white font-bold px-6 py-2 rounded-full">Cập nhật thông tin</button>
                        </div>
                    </form>
                </div>
            `;
        }

        function updateUserProfile() {
            const name = document.getElementById('pf-name').value.trim();
            const phone = document.getElementById('pf-phone').value.trim();
            if (!name) return;
            state.currentSession.name = name;
            state.currentSession.phone = phone;
            const acc = state.accounts.find(a => a.id === state.currentSession.id);
            if (acc) { acc.name = name; acc.phone = phone; }
            saveState(); renderHeader(); showToast('Đã cập nhật thông tin cá nhân!');
        }

        function openCustomerTicket(ticketId) {
            const ticket = state.tickets.find(t => t.id === ticketId);
            if (!ticket) return;
            state.selectedTicketId = ticketId;
            if (ticket.status === 'Chờ thanh toán') {
                if (ticket.expiresAt && ticket.expiresAt <= Date.now()) {
                    ticket.status = 'Đã hủy';
                    ticket.paymentStatus = 'Hết thời gian thanh toán';
                    if (state.pendingOrderId === ticket.id) state.pendingOrderId = null;
                    saveState();
                    showToast('Đơn đặt vé đã hết hạn thanh toán.', 'error');
                    renderApp();
                    return;
                }
                state.pendingOrderId = ticket.id;
                state.selectedShowtimeId = ticket.showtimeId;
                state.selectedSeats = [...ticket.seats];
                state.paymentMethod = ticket.method || 'VietQR';
                state.paymentConfirmed = false;
                navigate('payment');
                return;
            }
            renderApp();
        }

        function renderTicketsView() {
            const list = state.tickets.filter(t => t.customerId === state.currentSession?.id || (!t.customerId && t.customer === state.currentSession?.name));
            const tk = list.find(t => t.id === state.selectedTicketId) || list[0];
            return `
                <div class="max-w-6xl mx-auto px-4 sm:px-6 py-10 fade-in">
                    <h1 class="text-2xl font-extrabold text-center mb-8">Vé của tôi</h1>
                    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
                        <div class="lg:col-span-5 bg-[#6b625f] rounded-[18px] p-6 border border-white/10">
                            ${tk ? `
                                <div class="flex items-center gap-4">
                                    ${tk.status === 'Đã thanh toán' || tk.status === 'Đã Check-in' ? `<div class="bg-white p-2 rounded-xl shrink-0"><img src="${getAssetSrc('Logo/qrcode_438109088_cf13b508a6a126345596cdaf7aa74169.png')}" class="w-28 h-28 object-contain" onerror="applyImgFallback(this,'qr','${tk.id}')"></div>` : `<div class="w-28 h-28 rounded-xl bg-white/10 flex items-center justify-center text-center text-xs text-amber-200 p-2">Chưa phát hành mã QR</div>`}
                                    <div class="text-xs space-y-1">
                                        <div class="font-bold text-sm">${tk.movieTitle}</div>
                                        <div>Mã vé: <strong class="font-mono">${tk.id}</strong></div>
                                        <div>Suất: <strong>${tk.time} (${tk.date})</strong> • Phòng ${tk.room}</div>
                                        <div>Ghế: <strong>${tk.seats.join(', ')}</strong></div>
                                        <div>Trạng thái: <strong class="${tk.status === 'Đã thanh toán' ? 'text-emerald-300' : 'text-amber-300'}">${tk.status}</strong></div>
                                        <div>Tổng: <strong class="text-amber-300">${formatVND(tk.total)}</strong></div>
                                    </div>
                                </div>
                            ` : '<p class="text-center text-gray-300">Chưa có vé nào.</p>'}
                        </div>
                        <div class="lg:col-span-7 bg-[#6b625f] rounded-[18px] p-6 border border-white/10 overflow-x-auto">
                            <table class="w-full text-xs sm:text-sm text-left">
                                <thead><tr class="border-b border-white/20"><th class="pb-2">Mã vé</th><th class="pb-2">Phim</th><th class="pb-2">Ghế</th><th class="pb-2">Trạng thái</th><th class="pb-2 text-right">Tổng tiền</th></tr></thead>
                                <tbody class="divide-y divide-white/10">
                                    ${list.map(t => `
                                        <tr onclick="openCustomerTicket('${t.id}')" class="cursor-pointer hover:bg-white/10">
                                            <td class="py-2.5 font-mono">${t.id}</td><td class="py-2.5 font-bold">${t.movieTitle}</td><td class="py-2.5">${t.seats.join(', ')}</td><td class="py-2.5">${t.status}</td><td class="py-2.5 text-right text-amber-300 font-bold">${formatVND(t.total)}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            `;
        }

        function downloadDataBackup(){
            if(state.currentSession?.roleId!=='admin')return showToast('Chỉ Admin được sao lưu dữ liệu.','error');
            const data={exportedAt:new Date().toISOString(),movies:state.movies,showtimes:state.showtimes,accounts:state.accounts,tickets:state.tickets,bookedSeatsByShowtime:state.bookedSeatsByShowtime,maintenanceSeatsByRoom:state.maintenanceSeatsByRoom,customSeatTypesByRoom:state.customSeatTypesByRoom};
            const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`CineStar_Backup_${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(url);showToast('Đã tải bản sao lưu dữ liệu.');
        }
        function restoreDataBackup(event){
            if(state.currentSession?.roleId!=='admin')return showToast('Chỉ Admin được khôi phục dữ liệu.','error');
            const file=event.target.files?.[0];if(!file)return;const reader=new FileReader();reader.onload=()=>{try{const d=JSON.parse(reader.result);if(!Array.isArray(d.movies)||!Array.isArray(d.showtimes)||!Array.isArray(d.tickets)||!Array.isArray(d.accounts))throw new Error('invalid');['movies','showtimes','tickets','accounts','bookedSeatsByShowtime','maintenanceSeatsByRoom','customSeatTypesByRoom'].forEach(k=>{if(d[k]!==undefined)state[k]=d[k]});saveState();renderApp();showToast('Khôi phục dữ liệu thành công.');}catch(e){showToast('File sao lưu không hợp lệ.','error')}};reader.readAsText(file);event.target.value='';
        }

        function renderLoginView() {
            return `
                <div class="max-w-4xl mx-auto px-4 py-10 fade-in space-y-6">
                    <div class="bg-[#8db0cc] rounded-3xl p-6 sm:p-8 grid grid-cols-1 md:grid-cols-2 gap-8 items-center shadow-2xl">
                        <div class="bg-white text-gray-800 rounded-2xl p-6 space-y-4 shadow-lg">
                            <div class="flex border-b border-gray-200 pb-2 gap-4 text-sm font-extrabold">
                                <button onclick="state.authTab='login'; renderApp();" class="${state.authTab==='login'?'text-[#e61919] border-b-2 border-[#e61919] pb-1':'text-gray-400'}">Đăng nhập</button>
                                <button onclick="state.authTab='register'; renderApp();" class="${state.authTab==='register'?'text-[#e61919] border-b-2 border-[#e61919] pb-1':'text-gray-400'}">Đăng ký</button>
                            </div>
                            ${state.authTab === 'login' ? `
                                <form onsubmit="handleLoginSubmit(event)" class="space-y-3.5 text-sm">
                                    <div>
                                        <label class="block text-xs font-bold text-gray-600 mb-1">Email / Tên đăng nhập</label>
                                        <input id="login-user" type="text" required placeholder="Nhập email..." class="w-full border border-gray-300 rounded-xl px-4 py-2.5 focus:outline-none focus:border-[#2B8CE6]">
                                    </div>
                                    <div>
                                        <label class="block text-xs font-bold text-gray-600 mb-1">Mật khẩu</label>
                                        <input id="login-pass" type="password" required placeholder="Nhập mật khẩu..." class="w-full border border-gray-300 rounded-xl px-4 py-2.5 focus:outline-none focus:border-[#2B8CE6]">
                                    </div>
                                    <button type="submit" class="w-full bg-[#e61919] hover:bg-red-700 text-white font-bold py-2.5 rounded-xl shadow transition">Đăng nhập</button>
                                </form>
                            ` : `
                                <form onsubmit="handleRegisterSubmit(event)" class="space-y-3 text-sm">
                                    <input id="reg-name" type="text" required placeholder="Họ và tên" class="w-full border border-gray-300 rounded-xl px-4 py-2">
                                    <input id="reg-user" type="email" required placeholder="Email đăng nhập" class="w-full border border-gray-300 rounded-xl px-4 py-2">
                                    <input id="reg-phone" type="text" required placeholder="Số điện thoại" class="w-full border border-gray-300 rounded-xl px-4 py-2">
                                    <input id="reg-pass" type="password" required minlength="6" placeholder="Mật khẩu (ít nhất 6 ký tự)" class="w-full border border-gray-300 rounded-xl px-4 py-2">
                                    <input id="reg-pass-confirm" type="password" required minlength="6" placeholder="Xác nhận mật khẩu" class="w-full border border-gray-300 rounded-xl px-4 py-2">
                                    <button type="submit" class="w-full bg-[#2B8CE6] hover:bg-blue-600 text-white font-bold py-2.5 rounded-xl shadow">Đăng ký tài khoản Khách hàng</button>
                                </form>
                            `}
                        </div>
                        <div class="flex flex-col items-center text-center text-[#1A2B49] space-y-3">
                            ${renderLogoImg('h-32 w-auto')}
                            <p class="text-xs font-semibold max-w-xs">Hệ thống tách biệt phiên đăng nhập: Tài khoản Khách hàng chỉ sử dụng giao diện đặt vé bên ngoài; Tài khoản Quản trị đăng nhập trực tiếp vào Cổng Admin.</p>
                        </div>
                    </div>

                </div>
            `;
        }

        function handleLoginSubmit(e) {
            e.preventDefault();
            const u = document.getElementById('login-user').value.trim().toLowerCase();
            const p = document.getElementById('login-pass').value;
            const acc = state.accounts.find(a => a.username.toLowerCase() === u && a.password === p);
            if (!acc) {
                showToast('Sai email hoặc mật khẩu!', 'error');
                return;
            }
            if (!acc.active) {
                showToast('Tài khoản này đã bị khóa bởi quản trị viên!', 'error');
                return;
            }
            const issuedAt = Date.now();
            const payload = { sub: acc.id, name: acc.name, role: acc.roleId, iat: issuedAt, exp: issuedAt + 8 * 60 * 60 * 1000 };
            const base64url = value => btoa(unescape(encodeURIComponent(JSON.stringify(value)))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
            // Token mô phỏng để demo luồng JWT ở front-end; chữ ký bảo mật cần backend giữ secret.
            const demoToken = `${base64url({alg:'none',typ:'JWT'})}.${base64url(payload)}.demo`;
            state.currentSession = { id: acc.id, name: acc.name, username: acc.username, phone: acc.phone, roleId: acc.roleId, token: demoToken, tokenExpiresAt: payload.exp };
            saveState();
            if (acc.roleId === 'user') {
                showToast(`Chào mừng ${acc.name}!`);
                const nextView = state.returnAfterLogin;
                state.returnAfterLogin = null;
                navigate(nextView === 'seats' || nextView === 'payment' ? nextView : 'home');
            } else {
                const r = getCurrentRole();
                showToast(`Đăng nhập Cổng Quản trị thành công (${r ? r.name : 'Admin'})!`);
                navigate('admin', { adminSubView: null });
            }
        }

        function handleRegisterSubmit(e) {
            e.preventDefault();
            const name = document.getElementById('reg-name').value.trim();
            const username = document.getElementById('reg-user').value.trim().toLowerCase();
            const phone = document.getElementById('reg-phone').value.trim();
            const password = document.getElementById('reg-pass').value;
            const confirmPassword = document.getElementById('reg-pass-confirm').value;
            if (!name || !username || !phone || !password || !confirmPassword) {
                showToast('Vui lòng nhập đầy đủ thông tin đăng ký.', 'error');
                return;
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username)) {
                showToast('Email không đúng định dạng.', 'error');
                return;
            }
            if (!/^(0|\+84)[0-9]{9,10}$/.test(phone)) {
                showToast('Số điện thoại không đúng định dạng.', 'error');
                return;
            }
            if (password.length < 6) {
                showToast('Mật khẩu phải có ít nhất 6 ký tự.', 'error');
                return;
            }
            if (password !== confirmPassword) {
                showToast('Mật khẩu xác nhận không khớp.', 'error');
                return;
            }
            if (state.accounts.some(a => a.username.toLowerCase() === username)) {
                showToast('Email này đã được đăng ký!', 'error');
                return;
            }
            if (state.accounts.some(a => a.phone && a.phone === phone)) {
                showToast('Số điện thoại này đã được đăng ký!', 'error');
                return;
            }
            const newAcc = { id: Date.now(), name, username, password, phone, roleId: 'user', active: true };
            state.accounts.push(newAcc);
            state.currentSession = null;
            state.authTab = 'login';
            saveState();
            navigate('login');
            showToast('Đăng ký thành công! Vui lòng đăng nhập bằng email và mật khẩu vừa tạo.');
        }

        function renderApp() {
            const root = document.getElementById('app-root');
            switch (state.view) {
                case 'admin': root.innerHTML = isAdminSession() ? renderAdminView() : renderHomeView(); break;
                case 'home': root.innerHTML = renderHomeView(); break;
                case 'schedule': root.innerHTML = renderScheduleView(); break;
                case 'detail': root.innerHTML = renderDetailView(); break;
                case 'seats': root.innerHTML = renderSeatsView(); break;
                case 'payment': root.innerHTML = renderPaymentView(); break;
                case 'prices': root.innerHTML = renderPricesView(); break;
                case 'promotions': root.innerHTML = renderPromotionsView(); break;
                case 'profile': root.innerHTML = renderProfileView(); break;
                case 'tickets': root.innerHTML = renderTicketsView(); break;
                case 'login': root.innerHTML = renderLoginView(); break;
                default: root.innerHTML = renderHomeView();
            }
        }

        window.addEventListener('storage', event => {
            if (event.key !== STORAGE_KEY || !event.newValue) return;
            try {
                const fresh = JSON.parse(event.newValue);
                ['movies','showtimes','accounts','tickets','bookedSeatsByShowtime','maintenanceSeatsByRoom','customSeatTypesByRoom','currentSession','pendingOrderId'].forEach(k => { if (fresh[k] !== undefined) state[k] = fresh[k]; });
                if (state.view === 'seats' || state.view === 'payment' || state.adminSubView === 'sales' || state.adminSubView === 'rooms') renderApp();
            } catch (err) { console.warn('Không đồng bộ được dữ liệu giữa các tab:', err); }
        });

        window.onload = function() {
            // Kích hoạt sao lưu tự động mỗi ngày khi mở ứng dụng.
            saveState();
            renderFooterAssets();
            handleHashGuard();
            renderHeader();
            renderApp();
            CINESTAR_API.bootstrap().catch(error => {
                console.error('Không kết nối được SQL Server API:', error);
                showToast('Chưa kết nối được máy chủ dữ liệu. Hãy kiểm tra Backend/SQL Server.', 'error');
            });
            window.setInterval(() => {
                CINESTAR_API.refreshSeats().catch(error => console.warn('Lỗi đồng bộ ghế:', error));
            }, 5000);
        };
