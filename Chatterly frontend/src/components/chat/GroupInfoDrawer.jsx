import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  BellOff,
  Camera,
  Check,
  Crown,
  LogOut,
  Pencil,
  Save,
  Shield,
  UserMinus,
  UserPlus,
  Timer,
  Lock,
  Flag,
  X,
} from "lucide-react";
import Avatar from "../common/Avatar.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  addGroupMembers,
  getConversationDetail,
  leaveGroupConversation,
  removeGroupMember,
  updateGroupConversation,
  updateGroupMemberRole,
  setConversationDisappearing,
} from "../../services/chatService.js";
import { getFriends } from "../../services/friendService.js";
import  ReportModal  from "../common/ReportModal.jsx";

export default function GroupInfoDrawer({
  conversation,
  currentUserId,
  onlineUsers,
  onClose,
  onUpdated,
  onLeftGroup,
  onToggleMute,
}) {
  const { showToast } = useToast();

  const [detail, setDetail] = useState(conversation);
  const [loadingDetail, setLoadingDetail] = useState(Boolean(conversation?.id));
  const [editingInfo, setEditingInfo] = useState(false);
  const [editTitle, setEditTitle] = useState(conversation?.title || "");
  const [editDescription, setEditDescription] = useState(
    conversation?.description || "",
  );
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(
    conversation?.displayAvatar || "",
  );
  const [savingInfo, setSavingInfo] = useState(false);

  const [addingMembers, setAddingMembers] = useState(false);
  const [friends, setFriends] = useState([]);
  const [selectedFriendIds, setSelectedFriendIds] = useState([]);
  const [busyKey, setBusyKey] = useState("");

  const [reportTarget, setReportTarget] = useState(null);


  useEffect(() => {
    if (!conversation?.id) return undefined;
    let cancelled = false;

    getConversationDetail(conversation.id, currentUserId)
      .then((fresh) => {
        if (cancelled || !fresh) return;
        setDetail(fresh);
        setEditTitle(fresh.title || "");
        setEditDescription(fresh.description || "");
        setAvatarPreview(fresh.displayAvatar || "");
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [conversation?.id, currentUserId]);

  useEffect(() => {
    if (!addingMembers || conversation?.type !== "group") return undefined;
    let cancelled = false;
    getFriends()
      .then((list) => {
        if (!cancelled) setFriends(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [addingMembers, conversation?.type]);

  useEffect(() => {
    return () => {
      if (avatarPreview && avatarPreview.startsWith("blob:")) {
        URL.revokeObjectURL(avatarPreview);
      }
    };
  }, [avatarPreview]);

  const activeConv = detail || conversation;
  const isGroup = activeConv?.type === "group";
  const myRole = activeConv?.my_role || "member";
  const isOwner = myRole === "owner";
  const isAdminOrOwner = isOwner || myRole === "admin";
  const participants = useMemo(
    () => activeConv?.participants || [],
    [activeConv],
  );

  const availableFriends = useMemo(() => {
    const existingIds = new Set(participants.map((p) => p.id));
    return friends.filter((f) => !existingIds.has(f.id));
  }, [friends, participants]);

  if (!activeConv) return null;

  const other = activeConv.otherParticipant;
  const isOtherOnline = other
    ? Boolean(onlineUsers?.[other.id]?.is_online ?? other.is_online)
    : false;

  function handleAvatarSelect(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Please select an image file.", "error");
      return;
    }
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  async function handleSaveGroupInfo(event) {
    event.preventDefault();
    if (savingInfo || !editTitle.trim()) return;
    setSavingInfo(true);
    try {
      const updated = await updateGroupConversation(
        activeConv.id,
        {
          title: editTitle.trim(),
          description: editDescription.trim(),
          ...(avatarFile ? { avatar: avatarFile } : {}),
        },
        currentUserId,
      );
      setDetail(updated);
      setAvatarFile(null);
      setEditingInfo(false);
      showToast("Group updated.", "success");
      await onUpdated?.();
    } catch (err) {
      showToast(err?.message || "Could not update group.", "error");
    } finally {
      setSavingInfo(false);
    }
  }

  function toggleFriendSelection(id) {
    setSelectedFriendIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleAddSelectedMembers() {
    if (selectedFriendIds.length === 0 || busyKey) return;
    setBusyKey("add-members");
    try {
      await addGroupMembers(activeConv.id, selectedFriendIds);
      const fresh = await getConversationDetail(activeConv.id, currentUserId);
      setDetail(fresh);
      setSelectedFriendIds([]);
      setAddingMembers(false);
      showToast("Members added to group.", "success");
      await onUpdated?.();
    } catch (err) {
      showToast(err?.message || "Could not add members.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleRemove(member) {
    if (busyKey) return;
    setBusyKey(`rem-${member.id}`);
    try {
      await removeGroupMember(activeConv.id, member.id);
      const fresh = await getConversationDetail(activeConv.id, currentUserId);
      setDetail(fresh);
      showToast(`Removed @${member.username}.`, "info");
      await onUpdated?.();
    } catch (err) {
      showToast(err?.message || "Could not remove member.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleRoleChange(member, nextRole) {
    if (busyKey) return;
    setBusyKey(`role-${member.id}`);
    try {
      await updateGroupMemberRole(activeConv.id, member.id, nextRole);
      const fresh = await getConversationDetail(activeConv.id, currentUserId);
      setDetail(fresh);
      showToast(
        `${member.displayName} is now ${nextRole === "admin" ? "an admin" : "a member"}.`,
        "success",
      );
      await onUpdated?.();
    } catch (err) {
      showToast(err?.message || "Could not update member role.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleLeave() {
    if (busyKey) return;
    setBusyKey("leave");
    try {
      await leaveGroupConversation(activeConv.id);
      showToast("You left the group.", "info");
      onLeftGroup?.();
    } catch (err) {
      showToast(err?.message || "Could not leave group.", "error");
    } finally {
      setBusyKey("");
    }
  }
  return (
    <aside
      className="chat-info-drawer"
      aria-label={isGroup ? "Group information" : "Contact details"}
    >
      <div className="drawer-head">
        <h3>{isGroup ? "Group info" : "Conversation details"}</h3>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close details"
        >
          <X size={18} />
        </button>
      </div>

      <div className="drawer-scroll">
        <div className="drawer-hero">
          <Avatar
            name={activeConv.displayTitle}
            src={avatarPreview || activeConv.displayAvatar}
            size="xl"
            online={!isGroup ? isOtherOnline : undefined}
          />
          <h2>{activeConv.displayTitle}</h2>
          {isGroup ? (
            <span className="drawer-subtitle">
              Group · {participants.length} member
              {participants.length === 1 ? "" : "s"}
            </span>
          ) : (
            other && <span className="drawer-subtitle">@{other.username}</span>
          )}
          {(activeConv.description || other?.about) && (
            <p className="drawer-description">
              {isGroup ? activeConv.description : other.about}
            </p>
          )}
          {loadingDetail && (
            <small className="drawer-muted">Refreshing details…</small>
          )}
        </div>

        {isGroup && isAdminOrOwner && editingInfo && (
          <form className="group-edit-box" onSubmit={handleSaveGroupInfo}>
            <div className="group-edit-avatar-row">
              <label className="secondary-action" style={{ cursor: "pointer" }}>
                <Camera size={14} /> Change group photo
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handleAvatarSelect}
                />
              </label>
              {avatarFile && <small>{avatarFile.name}</small>}
            </div>

            <label>
              Group name
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                maxLength={120}
                required
              />
            </label>

            <label>
              Description
              <textarea
                rows={2}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                maxLength={300}
                placeholder="Add a group description..."
              />
            </label>

            <div className="group-edit-actions">
              <button
                type="button"
                className="secondary-action"
                onClick={() => {
                  setEditingInfo(false);
                  setAvatarFile(null);
                  setAvatarPreview(activeConv.displayAvatar || "");
                }}
                disabled={savingInfo}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="primary-action"
                disabled={savingInfo || !editTitle.trim()}
              >
                <Save size={14} />
                {savingInfo ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}

        <div className="drawer-action-row">
          <button
            type="button"
            className="secondary-action"
            onClick={() => onToggleMute(!activeConv.is_muted)}
          >
            {activeConv.is_muted ? (
              <>
                <Bell size={15} /> Unmute notifications
              </>
            ) : (
              <>
                <BellOff size={15} /> Mute notifications
              </>
            )}
          </button>

          {!isGroup && other && (
            <button
              type="button"
              className="secondary-action friend-danger-btn"
              onClick={() =>
                setReportTarget({
                  userId: other.id,
                  label: other.displayName || `@${other.username}`,
                })
              }
            >
              <Flag size={15} /> Report user
            </button>
          )}

          {isGroup && isAdminOrOwner && !editingInfo && (
            <button
              type="button"
              className="secondary-action"
              onClick={() => setEditingInfo(true)}
            >
              <Pencil size={15} /> Edit group
            </button>
          )}
        </div>

        {!isGroup && other && (
          <div className="drawer-section">
            <h4>
              <Timer size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              Disappearing messages &amp; security
            </h4>
            <select
              value={activeConv.disappearingSeconds ?? ""}
              disabled={isGroup && !isAdminOrOwner}
              onChange={async (e) => {
                const raw = e.target.value;
                const val = raw === "" ? null : Number(raw);
                try {
                  await setConversationDisappearing(activeConv.id, val);
                  await onUpdated?.();
                  showToast(
                    val
                      ? "Disappearing messages timer updated."
                      : "Disappearing messages turned off.",
                    "success",
                  );
                } catch (err) {
                  showToast(
                    err?.message || "Could not update disappearing timer.",
                    "error",
                  );
                }
              }}
            >
              <option value="">Off</option>
              <option value="300">5 minutes</option>
              <option value="3600">1 hour</option>
              <option value="86400">24 hours</option>
              <option value="604800">7 days</option>
              <option value="2592000">30 days</option>
            </select>
            <small className="drawer-muted">
              <Lock size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
              Encryption epoch #{activeConv.encryptionEpoch || 1}
            </small>
          </div>
        )}

        {isGroup && (
          <div className="drawer-section">
            <div className="drawer-section-head">
              <h4>Members ({participants.length})</h4>
              {isAdminOrOwner && (
                <button
                  type="button"
                  className="text-action"
                  onClick={() => {
                    setAddingMembers((prev) => !prev);
                    setSelectedFriendIds([]);
                  }}
                >
                  <UserPlus size={14} style={{ verticalAlign: "middle" }} />{" "}
                  {addingMembers ? "Close" : "Add members"}
                </button>
              )}
            </div>

            {addingMembers && isAdminOrOwner && (
              <div className="group-add-members-box">
                {availableFriends.length === 0 ? (
                  <p className="drawer-muted">
                    All of your friends are already in this group.
                  </p>
                ) : (
                  <>
                    <div className="group-friend-pick-list">
                      {availableFriends.map((friend) => {
                        const checked = selectedFriendIds.includes(friend.id);
                        return (
                          <button
                            key={friend.id}
                            type="button"
                            className={`group-friend-pick ${checked ? "is-selected" : ""}`}
                            onClick={() => toggleFriendSelection(friend.id)}
                          >
                            <Avatar
                              name={friend.displayName}
                              src={friend.profile_picture}
                              size="sm"
                            />
                            <span>{friend.displayName}</span>
                            {checked && <Check size={14} />}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className="primary-action"
                      disabled={
                        busyKey === "add-members" ||
                        selectedFriendIds.length === 0
                      }
                      onClick={handleAddSelectedMembers}
                    >
                      <UserPlus size={14} />
                      {busyKey === "add-members"
                        ? "Adding…"
                        : `Add (${selectedFriendIds.length})`}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="drawer-member-list">
              {participants.map((member) => {
                const isSelf = member.id === currentUserId;
                const isMemberOnline = Boolean(
                  onlineUsers?.[member.id]?.is_online ?? member.is_online,
                );
                const canRemove =
                  !isSelf &&
                  ((isOwner && member.role !== "owner") ||
                    (myRole === "admin" && member.role === "member"));
                const canChangeRole =
                  isOwner && !isSelf && member.role !== "owner";

                return (
                  <div className="drawer-member-row" key={member.id}>
                    <Avatar
                      name={member.displayName}
                      src={member.profile_picture}
                      size="sm"
                      online={isMemberOnline}
                    />
                    <div className="drawer-member-copy">
                      <strong>
                        {member.displayName} {isSelf ? "(You)" : ""}
                      </strong>
                      <span>@{member.username}</span>
                    </div>

                    <div className="drawer-member-controls">
                      {member.role === "owner" && (
                        <span className="role-pill role-pill-owner">
                          <Crown size={11} /> Owner
                        </span>
                      )}
                      {member.role === "admin" && (
                        <span className="role-pill role-pill-admin">
                          <Shield size={11} /> Admin
                        </span>
                      )}

                      {canChangeRole && (
                        <button
                          type="button"
                          className="drawer-mini-btn"
                          disabled={busyKey === `role-${member.id}`}
                          onClick={() =>
                            handleRoleChange(
                              member,
                              member.role === "admin" ? "member" : "admin",
                            )
                          }
                        >
                          {member.role === "admin" ? "Demote" : "Make admin"}
                        </button>
                      )}

                      {canRemove && (
                        <button
                          type="button"
                          className="drawer-mini-btn drawer-mini-danger"
                          disabled={busyKey === `rem-${member.id}`}
                          onClick={() => handleRemove(member)}
                          title="Remove from group"
                          aria-label={`Remove ${member.displayName}`}
                        >
                          <UserMinus size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isGroup && (
          <div className="drawer-footer-danger">
            <button
              type="button"
              className="secondary-action friend-danger-btn"
              style={{ width: "100%" }}
              disabled={busyKey === "leave"}
              onClick={handleLeave}
            >
              <LogOut size={15} />
              {busyKey === "leave" ? "Leaving group…" : "Leave group"}
            </button>
          </div>
        )}
      </div>

      <ReportModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />
    </aside>
  );
}

