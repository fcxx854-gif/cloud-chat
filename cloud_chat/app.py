import sqlite3
from datetime import datetime
from flask import Flask, render_template, request, jsonify, session
from flask_socketio import SocketIO, join_room, emit
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__)
app.config['SECRET_KEY'] = 'tg-cloud-chat-secret-key-2026'
socketio = SocketIO(app, cors_allowed_origins="*")

DB_NAME = "chat_app.db"
online_users = set()

def get_db():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    with get_db() as conn:
        conn.execute('''
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                display_name TEXT NOT NULL,
                bio TEXT DEFAULT 'متاح عبر السحابة',
                cover_bg TEXT DEFAULT 'linear-gradient(135deg, #2b5278, #17212b)',
                avatar TEXT DEFAULT ''
            )
        ''')
        # ترقية تلقائية إذا كانت قاعدة البيانات القديمة موجودة
        try:
            conn.execute("ALTER TABLE users ADD COLUMN avatar TEXT DEFAULT ''")
        except sqlite3.OperationalError:
            pass

        conn.execute('''
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender TEXT NOT NULL,
                receiver TEXT NOT NULL,
                content TEXT NOT NULL,
                timestamp TEXT NOT NULL
            )
        ''')

init_db()

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/register', methods=['POST'])
def register():
    data = request.json
    username = data.get('username', '').strip().lower()
    password = data.get('password', '').strip()

    if len(username) < 3 or len(password) < 4:
        return jsonify({'error': 'المعرف (3 أحرف+) وكلمة المرور (4 أحرف+) مطلوبان'}), 400
    if ' ' in username:
        return jsonify({'error': 'اسم المستخدم يجب أن يكون بدون مسافات'}), 400

    hashed_pw = generate_password_hash(password)
    try:
        with get_db() as conn:
            conn.execute(
                'INSERT INTO users (username, password, display_name) VALUES (?, ?, ?)',
                (username, hashed_pw, username)
            )
        session['username'] = username
        return jsonify({'status': 'ok', 'username': username})
    except sqlite3.IntegrityError:
        return jsonify({'error': 'اسم المستخدم محجوز مسبقاً، اختر معرفاً آخر'}), 409

@app.route('/api/login', methods=['POST'])
def login():
    data = request.json
    username = data.get('username', '').strip().lower()
    password = data.get('password', '').strip()

    with get_db() as conn:
        user = conn.execute('SELECT * FROM users WHERE username = ?', (username,)).fetchone()

    if user and check_password_hash(user['password'], password):
        session['username'] = user['username']
        return jsonify({'status': 'ok', 'username': user['username']})
    return jsonify({'error': 'اسم المستخدم أو كلمة المرور غير صحيحة'}), 401

@app.route('/api/logout', methods=['POST'])
def logout():
    me = session.pop('username', None)
    if me in online_users:
        online_users.discard(me)
        socketio.emit('user_status', {'username': me, 'online': False})
    return jsonify({'status': 'ok'})

@app.route('/api/me')
def get_me():
    username = session.get('username')
    if not username:
        return jsonify({'logged_in': False}), 401
    with get_db() as conn:
        user = conn.execute(
            'SELECT username, display_name, bio, cover_bg, avatar FROM users WHERE username = ?',
            (username,)
        ).fetchone()
    if not user:
        return jsonify({'logged_in': False}), 401
    return jsonify({'logged_in': True, 'user': dict(user)})

@app.route('/api/profile', methods=['POST'])
def update_profile():
    username = session.get('username')
    if not username:
        return jsonify({'error': 'غير مصرح'}), 401
    data = request.json
    display_name = data.get('display_name', username).strip() or username
    bio = data.get('bio', '').strip()
    cover_bg = data.get('cover_bg', 'linear-gradient(135deg, #2b5278, #17212b)')
    avatar = data.get('avatar', '')

    with get_db() as conn:
        conn.execute(
            'UPDATE users SET display_name = ?, bio = ?, cover_bg = ?, avatar = ? WHERE username = ?',
            (display_name, bio, cover_bg, avatar, username)
        )
    return jsonify({'status': 'ok'})

@app.route('/api/find_user/<target>')
def find_user(target):
    if not session.get('username'):
        return jsonify({'error': 'غير مصرح'}), 401
    target = target.strip().lower().lstrip('@')
    if target == session['username']:
        return jsonify({'error': 'لا يمكنك فتح محادثة مع نفسك'}), 400
    with get_db() as conn:
        user = conn.execute(
            'SELECT username, display_name, bio, cover_bg, avatar FROM users WHERE username = ?',
            (target,)
        ).fetchone()
    if not user:
        return jsonify({'error': 'لا يوجد مستخدم بهذا المعرف'}), 404
    u_dict = dict(user)
    u_dict['online'] = target in online_users
    u_dict['last_message'] = ''
    u_dict['last_time'] = ''
    return jsonify({'user': u_dict})

@app.route('/api/chats')
def get_chats():
    me = session.get('username')
    if not me:
        return jsonify({'error': 'غير مصرح'}), 401
    with get_db() as conn:
        rows = conn.execute('''
            SELECT CASE WHEN sender = ? THEN receiver ELSE sender END AS partner,
                   MAX(id) as last_id
            FROM messages
            WHERE sender = ? OR receiver = ?
            GROUP BY partner
            ORDER BY last_id DESC
        ''', (me, me, me)).fetchall()

        chats = []
        for r in rows:
            p = r['partner']
            u = conn.execute(
                'SELECT username, display_name, bio, cover_bg, avatar FROM users WHERE username = ?', (p,)
            ).fetchone()
            last_msg = conn.execute(
                'SELECT content, timestamp, sender FROM messages WHERE id = ?', (r['last_id'],)
            ).fetchone()
            if u:
                u_dict = dict(u)
                u_dict['online'] = p in online_users
                u_dict['last_message'] = last_msg['content'] if last_msg else ''
                u_dict['last_time'] = last_msg['timestamp'] if last_msg else ''
                u_dict['last_sender'] = last_msg['sender'] if last_msg else ''
                chats.append(u_dict)
    return jsonify({'chats': chats})

@app.route('/api/messages/<partner>')
def get_messages(partner):
    me = session.get('username')
    if not me:
        return jsonify({'error': 'غير مصرح'}), 401
    with get_db() as conn:
        msgs = conn.execute('''
            SELECT sender, receiver, content, timestamp FROM messages
            WHERE (sender = ? AND receiver = ?) OR (sender = ? AND receiver = ?)
            ORDER BY id ASC
        ''', (me, partner, partner, me)).fetchall()
    return jsonify({'messages': [dict(m) for m in msgs]})

# --- أحداث Socket.IO الفورية ---
@socketio.on('connect')
def handle_connect():
    me = session.get('username')
    if me:
        join_room(me)
        online_users.add(me)
        emit('user_status', {'username': me, 'online': True}, broadcast=True)

@socketio.on('disconnect')
def handle_disconnect():
    me = session.get('username')
    if me and me in online_users:
        online_users.discard(me)
        emit('user_status', {'username': me, 'online': False}, broadcast=True)

@socketio.on('typing')
def handle_typing(data):
    me = session.get('username')
    receiver = data.get('receiver')
    if me and receiver:
        emit('partner_typing', {'sender': me, 'typing': data.get('typing', False)}, room=receiver)

@socketio.on('send_message')
def handle_send_message(data):
    me = session.get('username')
    if not me:
        return
    receiver = data.get('receiver', '').strip().lower()
    content = data.get('content', '').strip()
    if not receiver or not content:
        return

    timestamp = datetime.now().strftime('%I:%M %p')
    with get_db() as conn:
        conn.execute(
            'INSERT INTO messages (sender, receiver, content, timestamp) VALUES (?, ?, ?, ?)',
            (me, receiver, content, timestamp)
        )

    msg_payload = {
        'sender': me,
        'receiver': receiver,
        'content': content,
        'timestamp': timestamp
    }
    emit('new_message', msg_payload, room=receiver)
    emit('new_message', msg_payload, room=me)

if __name__ == '__main__':
    socketio.run(app, debug=True, port=5000)