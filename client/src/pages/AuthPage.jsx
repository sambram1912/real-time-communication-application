import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';

function parseInterestsPreview(raw) {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
}

export function AuthPage({ mode = 'login' }) {
  const isRegister = mode === 'register';
  const navigate = useNavigate();
  const { login, register } = useAuth();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [profession, setProfession] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [interestsInput, setInterestsInput] = useState('');
  const [bio, setBio] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const previewTags = parseInterestsPreview(interestsInput);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (isRegister) {
        await register({
          username,
          email,
          password,
          fullName,
          profession,
          company,
          location,
          interests: previewTags,
          bio,
        });
      } else {
        await login(email, password);
      }
      navigate('/lobby');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="center-shell">
      <div className="card" style={{ maxWidth: isRegister ? 560 : 440 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <Shield size={24} color="#2563eb" />
          <h1>SyncRoom</h1>
        </div>
        <p className="muted">
          {isRegister
            ? 'Create your account and add your profile details.'
            : 'Sign in to join a video & collaboration room.'}
        </p>

        <form className="form-stack" onSubmit={handleSubmit}>
          {error && <div className="error-banner">{error}</div>}

          {isRegister ? (
            <>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="username">Username *</label>
                  <input
                    id="username"
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    minLength={2}
                    placeholder="alex_dev"
                  />
                </div>
                <div className="field">
                  <label htmlFor="fullName">Full Name</label>
                  <input
                    id="fullName"
                    className="input"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="email">Email *</label>
                  <input
                    id="email"
                    className="input"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    placeholder="alex@example.com"
                  />
                </div>
                <div className="field">
                  <label htmlFor="password">Password *</label>
                  <input
                    id="password"
                    className="input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                    placeholder="At least 8 characters"
                  />
                </div>
              </div>

              <div className="section-divider">Profile details (optional)</div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="profession">Profession / Role</label>
                  <input
                    id="profession"
                    className="input"
                    value={profession}
                    onChange={(e) => setProfession(e.target.value)}
                    placeholder="Software Engineer"
                  />
                </div>
                <div className="field">
                  <label htmlFor="company">Company / Organization</label>
                  <input
                    id="company"
                    className="input"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="SyncRoom Labs"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="location">Location</label>
                  <input
                    id="location"
                    className="input"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Bengaluru, India"
                  />
                </div>
                <div className="field">
                  <label htmlFor="interests">Interests (comma-separated)</label>
                  <input
                    id="interests"
                    className="input"
                    value={interestsInput}
                    onChange={(e) => setInterestsInput(e.target.value)}
                    placeholder="WebRTC, AI, Design"
                  />
                </div>
              </div>

              {previewTags.length > 0 && (
                <div className="tag-list">
                  {previewTags.map((tag) => (
                    <span key={tag} className="tag-pill">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="field">
                <label htmlFor="bio">Short Bio</label>
                <textarea
                  id="bio"
                  className="input textarea"
                  rows={2}
                  maxLength={300}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell teammates what you're working on..."
                />
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  className="input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="alex@example.com"
                />
              </div>

              <div className="field">
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  placeholder="At least 8 characters"
                />
              </div>
            </>
          )}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? 'Please wait...'
              : isRegister
                ? 'Create Account'
                : 'Sign In'}
          </button>
        </form>

        <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>
          {isRegister ? (
            <>
              Already have an account?{' '}
              <Link to="/login" style={{ color: '#2563eb', fontWeight: 500 }}>
                Sign in
              </Link>
            </>
          ) : (
            <>
              Need an account?{' '}
              <Link to="/register" style={{ color: '#2563eb', fontWeight: 500 }}>
                Register
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
