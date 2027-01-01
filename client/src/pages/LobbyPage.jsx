import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Plus, ArrowRight, Briefcase, MapPin, Pencil, Check, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import { apiRequest } from '../services/api.js';

function initialsFor(user) {
  const source = user?.fullName || user?.username || 'U';
  return source
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function LobbyPage() {
  const { user, updateProfile, logout } = useAuth();
  const navigate = useNavigate();

  const [roomName, setRoomName] = useState('');
  const [roomId, setRoomId] = useState('');
  const [rooms, setRooms] = useState([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingProfile, setEditingProfile] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState('');
  const [fullName, setFullName] = useState('');
  const [profession, setProfession] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [interestsInput, setInterestsInput] = useState('');
  const [bio, setBio] = useState('');

  useEffect(() => {
    setFullName(user?.fullName || '');
    setProfession(user?.profession || '');
    setCompany(user?.company || '');
    setLocation(user?.location || '');
    setInterestsInput(Array.isArray(user?.interests) ? user.interests.join(', ') : '');
    setBio(user?.bio || '');
  }, [user]);

  useEffect(() => {
    let active = true;
    apiRequest('/api/rooms')
      .then((data) => {
        if (active) setRooms(data.rooms || []);
      })
      .catch(() => {
        // Keep lobby usable even if list fetch fails transiently
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleSaveProfile(e) {
    e.preventDefault();
    setError('');
    setProfileSuccess('');
    setProfileSaving(true);
    try {
      await updateProfile({
        fullName,
        profession,
        company,
        location,
        interests: interestsInput,
        bio,
      });
      setEditingProfile(false);
      setProfileSuccess('Profile updated.');
      setTimeout(() => setProfileSuccess(''), 2500);
    } catch (err) {
      setError(err.message || 'Could not update profile');
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      const data = await apiRequest('/api/rooms', {
        method: 'POST',
        body: { name: roomName.trim() || 'Untitled Room' },
      });
      navigate(`/room/${encodeURIComponent(data.room.id)}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinRoom(e) {
    e.preventDefault();
    const clean = roomId.trim();
    if (!clean) return;
    setError('');
    try {
      await apiRequest(`/api/rooms/${encodeURIComponent(clean)}`);
      navigate(`/room/${encodeURIComponent(clean)}`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleLogout() {
    await logout();
    navigate('/login');
  }

  const displayName = user?.fullName || user?.username;
  const roleLine = [user?.profession, user?.company].filter(Boolean).join(' · ');

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="topbar">
        <strong>EchoSpace</strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="muted">Signed in as {displayName}</span>
          <button type="button" className="btn" onClick={handleLogout}>
            <LogOut size={16} />
            Sign Out
          </button>
        </div>
      </header>

      <main className="center-shell" style={{ flex: 1, alignItems: 'flex-start', paddingTop: 40 }}>
        <div className="lobby-grid">
          {/* Profile Card */}
          <section className="card" style={{ maxWidth: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div className="profile-avatar">{initialsFor(user)}</div>
                <div>
                  <h2 style={{ fontSize: '1.15rem', marginBottom: 2 }}>{displayName}</h2>
                  <div className="muted" style={{ fontSize: '0.84rem' }}>
                    @{user?.username} · {user?.email}
                  </div>
                </div>
              </div>
              {!editingProfile && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '7px 10px' }}
                  onClick={() => setEditingProfile(true)}
                >
                  <Pencil size={14} />
                  Edit
                </button>
              )}
            </div>

            {profileSuccess && (
              <div className="info-banner" style={{ marginTop: 14 }}>
                {profileSuccess}
              </div>
            )}

            {editingProfile ? (
              <form className="form-stack" onSubmit={handleSaveProfile}>
                <div className="field">
                  <label htmlFor="p-fullName">Full Name</label>
                  <input
                    id="p-fullName"
                    className="input"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                  />
                </div>
                <div className="field">
                  <label htmlFor="p-profession">Profession / Role</label>
                  <input
                    id="p-profession"
                    className="input"
                    value={profession}
                    onChange={(e) => setProfession(e.target.value)}
                    placeholder="Software Engineer"
                  />
                </div>
                <div className="field">
                  <label htmlFor="p-company">Company / Organization</label>
                  <input
                    id="p-company"
                    className="input"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="EchoSpace Labs"
                  />
                </div>
                <div className="field">
                  <label htmlFor="p-location">Location</label>
                  <input
                    id="p-location"
                    className="input"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Bengaluru, India"
                  />
                </div>
                <div className="field">
                  <label htmlFor="p-interests">Interests (comma-separated)</label>
                  <input
                    id="p-interests"
                    className="input"
                    value={interestsInput}
                    onChange={(e) => setInterestsInput(e.target.value)}
                    placeholder="WebRTC, AI, Design"
                  />
                </div>
                <div className="field">
                  <label htmlFor="p-bio">Short Bio</label>
                  <textarea
                    id="p-bio"
                    className="input textarea"
                    rows={3}
                    maxLength={300}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="A quick note about you..."
                  />
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="submit" className="btn btn-primary" disabled={profileSaving}>
                    <Check size={15} />
                    {profileSaving ? 'Saving...' : 'Save Profile'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setEditingProfile(false)}
                    disabled={profileSaving}
                  >
                    <X size={15} />
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {roleLine && (
                  <div className="profile-detail-row">
                    <Briefcase size={15} />
                    <span>{roleLine}</span>
                  </div>
                )}
                {user?.location && (
                  <div className="profile-detail-row">
                    <MapPin size={15} />
                    <span>{user.location}</span>
                  </div>
                )}
                {user?.bio && (
                  <p className="muted" style={{ lineHeight: 1.45 }}>
                    {user.bio}
                  </p>
                )}
                {Array.isArray(user?.interests) && user.interests.length > 0 && (
                  <div className="tag-list" style={{ marginTop: 4 }}>
                    {user.interests.map((tag) => (
                      <span key={tag} className="tag-pill">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {!roleLine && !user?.location && !user?.bio && (!user?.interests || user.interests.length === 0) && (
                  <p className="muted" style={{ fontSize: '0.86rem' }}>
                    Click <strong>Edit</strong> to add your profession, location, interests, and bio.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Rooms Card */}
          <section className="card" style={{ maxWidth: '100%' }}>
            <h1>Start or join a room</h1>
            <p className="muted" style={{ marginBottom: 20 }}>
              Multi-user WebRTC video, screen sharing, whiteboard, encrypted files, and AI bot.
            </p>

            {error && (
              <div className="error-banner" style={{ marginBottom: 16 }}>
                {error}
              </div>
            )}

            <form className="form-stack" onSubmit={handleCreateRoom}>
              <div className="field">
                <label htmlFor="roomName">New Room Name</label>
                <input
                  id="roomName"
                  className="input"
                  placeholder="Design review"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  required
                  minLength={2}
                  maxLength={60}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                <Plus size={16} />
                {creating ? 'Creating...' : 'Create Room'}
              </button>
            </form>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '24px 0' }} />

            <form className="form-stack" onSubmit={handleJoinRoom}>
              <div className="field">
                <label htmlFor="roomId">Join Existing Room ID</label>
                <input
                  id="roomId"
                  className="input"
                  placeholder="e.g. design-review-a1b2c3"
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                />
              </div>
              <button type="submit" className="btn">
                <ArrowRight size={16} />
                Join Room
              </button>
            </form>

            {rooms.length > 0 && (
              <>
                <hr
                  style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '24px 0' }}
                />
                <div>
                  <div className="muted" style={{ marginBottom: 10 }}>
                    Your Rooms
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {rooms.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="btn"
                        style={{ justifyContent: 'space-between' }}
                        onClick={() => navigate(`/room/${encodeURIComponent(r.id)}`)}
                      >
                        <span>{r.name}</span>
                        <span className="muted" style={{ fontSize: '0.8rem' }}>
                          {r.id}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
