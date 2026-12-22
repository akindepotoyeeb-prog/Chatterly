import { useLocation, useNavigate } from "react-router-dom";
import {
  Archive,
  Bell,
  CircleHelp,
  ContactRound,
  LayoutDashboard,
  LogOut,
  Settings,
  UserRound,
  Palette,
  ShieldCheck,
  CircleDashed,
  KeyRound,
  Phone,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import Avatar from "../components/common/Avatar.jsx";
import Logo from "../components/common/Logo.jsx";
import ThemeToggle from "../components/common/ThemeToggle.jsx";

const links = [
  ["Chats", "/app", LayoutDashboard],
  ["Status", "/app/status", CircleDashed],
  ["Contacts", "/app/contacts", ContactRound],
  ["Notifications", "/app/notifications", Bell],
  ["Archived", "/app/archived", Archive],
  ["Settings", "/app/settings", Settings],
  ["Help centre", "/app/help", CircleHelp],
  ["Calls", "/app/calls", Phone],
];

const accountLinks = [
  ["My profile", "/app/profile", UserRound],
  ["Privacy", "/app/privacy", ShieldCheck],
  ["Appearance", "/app/appearance", Palette],
  ["Security", "/app/security", KeyRound],
];

function getDisplayName(user) {
  if (!user) return "Your account";
  const full = `${user.first_name || ""} ${user.last_name || ""}`.trim();
  return full || user.name || user.username || "Your account";
}

export default function WorkspacePage({
  title,
  subtitle,
  active,
  children,
  actions,
}) {
  const nav = useNavigate();
  const location = useLocation();
  const auth = useAuth();
  const toast = useToast();
  const user = auth.user;

  const currentPath = active || location.pathname;
  const displayName = getDisplayName(user);
  const avatarSrc = user?.profile_picture || user?.avatar || null;

  async function signOut() {
    try {
      await auth.signOut();
      nav("/sign-in", { replace: true });
    } catch (e) {
      toast.showToast(e.message || "Could not sign out.", "error");
    }
  }

  return (
    <div className="workspace-page">
      <aside className="workspace-sidebar">
        <button className="workspace-brand" onClick={() => nav("/app")}>
          <Logo showName />
        </button>

        <div className="workspace-sidebar-label">WORKSPACE</div>
        <nav className="workspace-nav" aria-label="Workspace navigation">
          {links.map(([label, path, Icon]) => (
            <button
              key={path}
              className={`workspace-nav-item ${currentPath === path ? "is-active" : ""}`}
              onClick={() => nav(path)}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
          {accountLinks.map(([label, path, Icon]) => (
            <button
              key={path}
              className={`workspace-nav-item workspace-nav-mobile-account ${currentPath === path ? "is-active" : ""}`}
              onClick={() => nav(path)}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="workspace-sidebar-bottom">
          {accountLinks.map(([label, path, Icon]) => (
            <button
              key={path}
              className={`workspace-nav-item ${currentPath === path ? "is-active" : ""}`}
              onClick={() => nav(path)}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}

          <div className="workspace-user">
            <Avatar name={displayName} src={avatarSrc} size="sm" />
            <div className="workspace-user-copy">
              <strong>{displayName}</strong>
              <span>{user?.username ? `@${user.username}` : user?.email || ""}</span>
            </div>
            <ThemeToggle />
          </div>

          <button className="workspace-nav-item" onClick={signOut}>
            <LogOut size={18} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="workspace-main">
        <header className="workspace-header">
          <div>
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="workspace-header-actions">{actions}</div>}
        </header>
        <div className="workspace-content">{children}</div>
      </main>
    </div>
  );
}
