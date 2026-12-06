let socket = null;
let currentUser = null;
let activePartner = null;
let isRegisterMode = false;
let selectedCoverBg = 'linear-gradient(135deg, #2b5278, #17212b)';
let selectedAvatar = '';
let chatPartners = {};
let typingTimeout = null;

// دالة حماية النصوص
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function showToast(msg) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 2800);
}

function applyAvatar(el, user) {
    if (user.avatar) {
        el.style.backgroundImage = `url(${user.avatar})`;
        el.textContent = '';
    } else {
        el.style.backgroundImage = '';
        el.textContent = (user.display_name || user.username)[0].toUpperCase();
    }
}

function applyCover(el, cover) {
    if (cover && cover.startsWith('data:image')) {
        el.style.background = `url(${cover}) center/cover`;
    } else {
        el.style.background = cover || 'linear-gradient(135deg, #2b5278, #17212b)';
    }
}

// --- تبويبات الدخول والتسجيل ---
const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const authSubmit = document.getElementById('auth-submit');
const authError = document.getElementById('auth-error');

tabLogin.onclick = () => {
    isRegisterMode = false;
    tabLogin.classList.add('active');
    tabRegister.classList.remove('active');
    authSubmit.textContent = 'دخول إلى المحادثات';
    authError.textContent = '';
};

tabRegister.onclick = () => {
    isRegisterMode = true;
    tabRegister.classList.add('active');
    tabLogin.classList.remove('active');
    authSubmit.textContent = 'إنشاء الحساب والبدء';
    authError.textContent = '';
};

document.getElementById('auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const username = document.getElementById('auth-username').value;
    const password = document.getElementById('auth-password').value;
    const url = isRegisterMode ? '/api/register' : '/api/login';

    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) {
        authError.textContent = data.error;
        return;
    }
    initApp();
};

// --- تهيئة التطبيق ---
async function initApp() {
    const res = await fetch('/api/me');
    if (!res.ok) return;
    const data = await res.json();
    currentUser = data.user;

    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app-screen').classList.remove('hidden');

    renderMyDrawerProfile();
    await loadChats();

    if (socket) socket.disconnect();
    socket = io();

    socket.on('new_message', (msg) => {
        const partner = msg.sender === currentUser.username ? msg.receiver : msg.sender;
        if (chatPartners[partner]) {
            chatPartners[partner].last_message = msg.content;
            chatPartners[partner].last_time = msg.timestamp;
            renderChatList();
        } else {
            loadChats();
        }
        if (activePartner === partner) {
            appendMessage(msg);
        } else if (msg.sender !== currentUser.username) {
            showToast(`رسالة جديدة من @${msg.sender}`);
        }
    });

    socket.on('user_status', ({ username, online }) => {
        if (chatPartners[username]) {
            chatPartners[username].online = online;
            renderChatList();
        }
        if (activePartner === username) {
            updatePartnerStatusUI(online, false);
        }
    });

    socket.on('partner_typing', ({ sender, typing }) => {
        if (activePartner === sender) {
            updatePartnerStatusUI(chatPartners[sender]?.online, typing);
        }
    });
}

function renderMyDrawerProfile() {
    document.getElementById('drawer-name').textContent = currentUser.display_name;
    document.getElementById('drawer-username').textContent = '@' + currentUser.username;
    applyAvatar(document.getElementById('drawer-avatar'), currentUser);
    applyCover(document.getElementById('drawer-cover'), currentUser.cover_bg);
}

async function loadChats() {
    const res = await fetch('/api/chats');
    const data = await res.json();
    chatPartners = {};
    data.chats.forEach(u => { chatPartners[u.username] = u; });
    renderChatList();
}

function renderChatList(filter = '') {
    const list = document.getElementById('chat-list');
    const users = Object.values(chatPartners).filter(u =>
        u.display_name.toLowerCase().includes(filter) || u.username.toLowerCase().includes(filter)
    );

    if (users.length === 0) {
        list.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">
                    <svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z" fill="currentColor"/></svg>
                </div>
                <p>${filter ? 'لا توجد نتائج مطابقة' : 'قائمة محادثاتك فارغة'}</p>
                <small>${filter ? 'جرّب البحث باسم آخر' : 'اضغط على زر القلم بالأسفل لبدء محادثة عبر المعرف'}</small>
            </div>`;
        return;
    }

    list.innerHTML = '';
    users.forEach(u => {
        const div = document.createElement('div');
        div.className = `chat-item ${activePartner === u.username ? 'active' : ''}`;
        div.innerHTML = `
            <div class="avatar-wrap">
                <div class="avatar"></div>
                <span class="status-dot ${u.online ? '' : 'hidden'}"></span>
            </div>
            <div class="chat-info">
                <div class="chat-row-top">
                    <span class="chat-name">${escapeHtml(u.display_name)}</span>
                    <span class="chat-time">${u.last_time || ''}</span>
                </div>
                <div class="chat-preview">${u.last_message ? escapeHtml(u.last_message) : '@' + escapeHtml(u.username)}</div>
            </div>
        `;
        applyAvatar(div.querySelector('.avatar'), u);
        div.onclick = () => openChat(u);
        list.appendChild(div);
    });
}

// البحث المباشر في الشريط الجانبي
document.getElementById('chat-search').oninput = (e) => {
    renderChatList(e.target.value.trim().toLowerCase());
};

async function openChat(user) {
    activePartner = user.username;
    renderChatList(document.getElementById('chat-search').value.trim().toLowerCase());

    document.getElementById('chat-placeholder').classList.add('hidden');
    document.getElementById('active-chat').classList.remove('hidden');

    document.getElementById('partner-name').textContent = user.display_name;
    applyAvatar(document.getElementById('partner-avatar'), user);
    updatePartnerStatusUI(user.online, false);

    const res = await fetch(`/api/messages/${user.username}`);
    const data = await res.json();
    const box = document.getElementById('messages-box');
    box.innerHTML = '';
    data.messages.forEach(appendMessage);
    document.getElementById('message-input').focus();
}

function updatePartnerStatusUI(online, typing) {
    const statusEl = document.getElementById('partner-status');
    const dotEl = document.getElementById('partner-online-dot');

    if (typing) {
        statusEl.textContent = 'يكتب الآن...';
        statusEl.className = 'partner-status typing';
        dotEl.classList.remove('hidden');
    } else if (online) {
        statusEl.textContent = 'متصل الآن';
        statusEl.className = 'partner-status online';
        dotEl.classList.remove('hidden');
    } else {
        const bio = chatPartners[activePartner]?.bio || 'آخر ظهور قريباً';
        statusEl.textContent = bio;
        statusEl.className = 'partner-status';
        dotEl.classList.add('hidden');
    }
}

function appendMessage(msg) {
    const box = document.getElementById('messages-box');
    const isMe = msg.sender === currentUser.username;
    const div = document.createElement('div');
    div.className = `msg ${isMe ? 'me' : 'other'}`;
    div.innerHTML = `
        <span>${escapeHtml(msg.content)}</span>
        <span class="msg-meta">
            <span>${msg.timestamp}</span>
            ${isMe ? '<span class="msg-ticks">✓✓</span>' : ''}
        </span>
    `;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
}

// إرسال رسالة ومؤشر الكتابة
const msgInput = document.getElementById('message-input');
msgInput.oninput = () => {
    if (!activePartner || !socket) return;
    socket.emit('typing', { receiver: activePartner, typing: true });
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        socket.emit('typing', { receiver: activePartner, typing: false });
    }, 1200);
};

document.getElementById('message-form').onsubmit = (e) => {
    e.preventDefault();
    const text = msgInput.value.trim();
    if (!text || !activePartner) return;
    socket.emit('send_message', { receiver: activePartner, content: text });
    socket.emit('typing', { receiver: activePartner, typing: false });
    msgInput.value = '';
};

// --- القائمة الجانبية المنزلقة (Drawer) ---
const navDrawer = document.getElementById('nav-drawer');
const drawerBackdrop = document.getElementById('drawer-backdrop');

function toggleDrawer(open) {
    navDrawer.classList.toggle('open', open);
    drawerBackdrop.classList.toggle('hidden', !open);
}

document.getElementById('open-drawer-btn').onclick = () => toggleDrawer(true);
drawerBackdrop.onclick = () => toggleDrawer(false);

// --- نافذة إضافة محادثة ---
const addChatModal = document.getElementById('add-chat-modal');
function openAddChatModal() {
    toggleDrawer(false);
    document.getElementById('add-chat-error').textContent = '';
    document.getElementById('target-username').value = '';
    addChatModal.classList.remove('hidden');
    setTimeout(() => document.getElementById('target-username').focus(), 100);
}
document.getElementById('open-add-chat').onclick = openAddChatModal;
document.getElementById('drawer-new-chat').onclick = openAddChatModal;

document.getElementById('confirm-add-chat').onclick = async () => {
    const target = document.getElementById('target-username').value.trim();
    if (!target) return;
    const res = await fetch(`/api/find_user/${encodeURIComponent(target)}`);
    const data = await res.json();
    if (!res.ok) {
        document.getElementById('add-chat-error').textContent = data.error;
        return;
    }
    chatPartners[data.user.username] = data.user;
    openChat(data.user);
    addChatModal.classList.add('hidden');
};

// --- نافذة تعديل الملف الشخصي ---
const profileModal = document.getElementById('profile-modal');
document.getElementById('open-profile-btn').onclick = () => {
    toggleDrawer(false);
    document.getElementById('edit-display-name').value = currentUser.display_name;
    document.getElementById('edit-bio').value = currentUser.bio;
    selectedCoverBg = currentUser.cover_bg;
    selectedAvatar = currentUser.avatar || '';
    applyCover(document.getElementById('preview-cover'), selectedCoverBg);
    applyAvatar(document.getElementById('preview-avatar'), currentUser);
    profileModal.classList.remove('hidden');
};

document.querySelectorAll('.bg-dot').forEach(dot => {
    dot.onclick = () => {
        document.querySelectorAll('.bg-dot').forEach(d => d.classList.remove('selected'));
        dot.classList.add('selected');
        selectedCoverBg = dot.dataset.bg;
        applyCover(document.getElementById('preview-cover'), selectedCoverBg);
    };
});

document.getElementById('upload-bg-file').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        selectedCoverBg = reader.result;
        applyCover(document.getElementById('preview-cover'), selectedCoverBg);
    };
    reader.readAsDataURL(file);
};

document.getElementById('upload-avatar-file').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        selectedAvatar = reader.result;
        applyAvatar(document.getElementById('preview-avatar'), { ...currentUser, avatar: selectedAvatar });
    };
    reader.readAsDataURL(file);
};

document.getElementById('save-profile-btn').onclick = async () => {
    const display_name = document.getElementById('edit-display-name').value.trim() || currentUser.username;
    const bio = document.getElementById('edit-bio').value.trim();

    await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            display_name,
            bio,
            cover_bg: selectedCoverBg,
            avatar: selectedAvatar
        })
    });

    currentUser.display_name = display_name;
    currentUser.bio = bio;
    currentUser.cover_bg = selectedCoverBg;
    currentUser.avatar = selectedAvatar;
    renderMyDrawerProfile();
    profileModal.classList.add('hidden');
    showToast('تم تحديث ملفك الشخصي بنجاح');
};

// إغلاق النوافذ وتبديل المظهر وتسجيل الخروج
document.querySelectorAll('.close-modal').forEach(btn => {
    btn.onclick = () => {
        addChatModal.classList.add('hidden');
        profileModal.classList.add('hidden');
    };
});

document.getElementById('theme-toggle').onclick = () => {
    const isLight = document.body.classList.toggle('light-mode');
    document.getElementById('theme-label').textContent = isLight ? 'الوضع الليلي' : 'الوضع النهاري';
};

document.getElementById('logout-btn').onclick = async () => {
    await fetch('/api/logout', { method: 'POST' });
    location.reload();
};

initApp();