import { useEffect, useMemo, useState } from "react";
import { Check, Lock, Search, UserCheck, UserMinus, Users } from "lucide-react";
import Avatar from "../common/Avatar.jsx";
import { getFriends } from "../../services/friendService.js";

const AUDIENCE_MODES = [
  {
    id: "my_friends",
    label: "My friends",
    description: "All accepted friends can view",
    Icon: Users,
  },
  {
    id: "friends_except",
    label: "Friends except",
    description: "Hide from selected friends",
    Icon: UserMinus,
  },
  {
    id: "only_share_with",
    label: "Only share with",
    description: "Only selected friends can view",
    Icon: UserCheck,
  },
];

export default function StatusAudiencePicker({
  privacyType,
  excludedUserIds,
  includedUserIds,
  onChange,
  disabled = false,
}) {
  const [friends, setFriends] = useState([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [search, setSearch] = useState("");

  const needsFriendList =
    privacyType === "friends_except" || privacyType === "only_share_with";

  useEffect(() => {
    if (!needsFriendList || friendsLoaded) return undefined;
    let cancelled = false;
    getFriends()
      .then((list) => {
        if (!cancelled) {
          setFriends(list);
          setFriendsLoaded(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingFriends(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsFriendList, friendsLoaded]);

  const selectedIds =
    privacyType === "friends_except" ? excludedUserIds : includedUserIds;

  const filteredFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter((f) =>
      `${f.displayName} ${f.username}`.toLowerCase().includes(q),
    );
  }, [friends, search]);

  function handleModeSelect(nextMode) {
    if (disabled || nextMode === privacyType) return;
    if (
      (nextMode === "friends_except" || nextMode === "only_share_with") &&
      !friendsLoaded
    ) {
      setLoadingFriends(true);
    }
    onChange({
      privacy_type: nextMode,
      excluded_user_ids: nextMode === "friends_except" ? excludedUserIds : [],
      included_user_ids: nextMode === "only_share_with" ? includedUserIds : [],
    });
  }


  function toggleFriend(userId) {
    if (disabled) return;
    const exists = selectedIds.includes(userId);
    const nextList = exists
      ? selectedIds.filter((id) => id !== userId)
      : [...selectedIds, userId];

    onChange({
      privacy_type: privacyType,
      excluded_user_ids: privacyType === "friends_except" ? nextList : [],
      included_user_ids: privacyType === "only_share_with" ? nextList : [],
    });
  }

  return (
    <div className="status-audience-box">
      <div className="status-audience-header">
        <Lock size={14} />
        <span>Who can see this status</span>
      </div>

      <div className="status-audience-modes" role="radiogroup" aria-label="Status audience">
        {AUDIENCE_MODES.map(({ id, label, description, Icon }) => {
          const active = privacyType === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              className={`status-audience-mode ${active ? "is-selected" : ""}`}
              onClick={() => handleModeSelect(id)}
            >
              <Icon size={15} />
              <div>
                <strong>{label}</strong>
                <small>{description}</small>
              </div>
            </button>
          );
        })}
      </div>

      {needsFriendList && (
        <div className="status-audience-picker">
          <div className="status-audience-picker-top">
            <strong>
              {privacyType === "friends_except"
                ? `Excluded friends (${excludedUserIds.length})`
                : `Selected friends (${includedUserIds.length})`}
            </strong>
            <div className="status-audience-search">
              <Search size={13} />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter friends…"
                disabled={disabled}
              />
            </div>
          </div>

          {loadingFriends ? (
            <p className="drawer-muted">Loading your friends…</p>
          ) : friends.length === 0 ? (
            <p className="drawer-muted">
              You have no accepted friends yet. Add friends first to customize
              status audience.
            </p>
          ) : (
            <div className="status-audience-friend-list">
              {filteredFriends.map((friend) => {
                const checked = selectedIds.includes(friend.id);
                return (
                  <button
                    key={friend.id}
                    type="button"
                    disabled={disabled}
                    className={`status-audience-friend ${checked ? "is-selected" : ""}`}
                    onClick={() => toggleFriend(friend.id)}
                  >
                    <Avatar
                      name={friend.displayName}
                      src={friend.profile_picture}
                      size="sm"
                    />
                    <span className="status-audience-friend-copy">
                      <strong>{friend.displayName}</strong>
                      <small>@{friend.username}</small>
                    </span>
                    <span className="status-audience-check" aria-hidden="true">
                      {checked && <Check size={12} />}
                    </span>
                  </button>
                );
              })}
              {filteredFriends.length === 0 && (
                <p className="drawer-muted">No friends match “{search}”.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

