import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Ban,
  BookUser,
  Check,
  Clock,
  Mail,
  MessageCircle,
  Phone,
  Search,
  ShieldBan,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import Avatar from "../components/common/Avatar.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import EmptyState from "../components/common/EmptyState.jsx";
import { useChatUI } from "../context/ChatContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { normalizeConversation } from "../services/chatService.js";

import {
  acceptFriendRequest,
  blockUser,
  cancelFriendRequest,
  getBlockedUsers,
  getFriends,
  getIncomingRequests,
  getOrCreateDirectConversation,
  getOutgoingRequests,
  rejectFriendRequest,
  removeFriend,
  searchUsers,
  sendFriendRequest,
  unblockUser,
} from "../services/friendService.js";
import ContactDiscoveryModal from "../components/contacts/ContactDiscoveryModal.jsx";

const TABS = [
  { id: "friends", label: "Friends" },
  { id: "incoming", label: "Incoming" },
  { id: "outgoing", label: "Sent" },
  { id: "blocked", label: "Blocked" },
];



function RelationshipBadge({ status }) {
  switch (status) {
    case "friends":
      return (
        <span className="profile-pill profile-pill-verified">
          <UserCheck size={12} /> Friends
        </span>
      );
    case "incoming_pending":
      return (
        <span className="profile-pill profile-pill-warning">
          <Clock size={12} /> Wants to connect
        </span>
      );
    case "outgoing_pending":
      return (
        <span className="friends-status-neutral">
          <Clock size={12} /> Request sent
        </span>
      );
    default:
      return null;
  }
}

function PrivacyFilteredMeta({ user }) {
  return (
    <div className="friends-meta-stack">
      <span className="friends-username">@{user.username}</span>
      {user.about && <p className="friends-about">{user.about}</p>}
      {(user.email || user.phone_number) && (
        <div className="friends-contact-pills">
          {user.email && (
            <span>
              <Mail size={12} /> {user.email}
            </span>
          )}
          {user.phone_number && (
            <span>
              <Phone size={12} /> {user.phone_number}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export default function ContactsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { openChat, setConversations } = useChatUI();
  const { user: currentUser } = useAuth();

  const [activeTab, setActiveTab] = useState("friends");
  const [friends, setFriends] = useState([]);
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  


  // Global user search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  // Track in-flight button IDs so users can't double-submit
  const [busyIds, setBusyIds] = useState({});

  // contact discovery
  const [discoveryOpen, setDiscoveryOpen] = useState(false);


  const setItemBusy = (key, value) => {
    setBusyIds((prev) => ({ ...prev, [key]: value }));
  };

    const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [friendsData, incomingData, outgoingData, blockedData] =
        await Promise.all([
          getFriends(),
          getIncomingRequests(),
          getOutgoingRequests(),
          getBlockedUsers(),
        ]);
      setFriends(friendsData);
      setIncoming(incomingData);
      setOutgoing(outgoingData);
      setBlocked(blockedData);
    } catch (err) {
      setLoadError(err?.message || "Unable to load your friends and requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getFriends(),
      getIncomingRequests(),
      getOutgoingRequests(),
      getBlockedUsers(),
    ])
      .then(([friendsData, incomingData, outgoingData, blockedData]) => {
        if (cancelled) return;
        setFriends(friendsData);
        setIncoming(incomingData);
        setOutgoing(outgoingData);
        setBlocked(blockedData);
        setLoadError("");
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err?.message || "Unable to load your friends and requests.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const trimmedSearch = searchQuery.trim();
  const isSearchingMode = trimmedSearch.length >= 2;

  function handleSearchInputChange(value) {
    setSearchQuery(value);
    if (value.trim().length < 2) {
      setSearchResults([]);
      setSearchError("");
      setSearching(false);
    }
  }

  useEffect(() => {
    if (trimmedSearch.length < 2) return undefined;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setSearchError("");
      try {
        const results = await searchUsers(trimmedSearch);
        if (!cancelled) setSearchResults(results);
      } catch (err) {
        if (!cancelled) {
          setSearchError(err?.message || "Search failed. Please try again.");
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedSearch]);

  const refreshSearchIfActive = useCallback(async () => {
    if (trimmedSearch.length < 2) return;
    try {
      const results = await searchUsers(trimmedSearch);
      setSearchResults(results);
    } catch {
      /* ignore background refresh errors */
    }
  }, [trimmedSearch]);

  const incomingByUserId = useMemo(() => {

    const map = new Map();
    incoming.forEach((req) => {
      if (req.user?.id) map.set(req.user.id, req.id);
    });
    return map;
  }, [incoming]);

  const outgoingByUserId = useMemo(() => {
    const map = new Map();
    outgoing.forEach((req) => {
      if (req.user?.id) map.set(req.user.id, req.id);
    });
    return map;
  }, [outgoing]);

  async function handleStartChat(person) {
    const key = `chat-${person.id}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      const rawConv = await getOrCreateDirectConversation(person.id);
      const conversation = normalizeConversation(rawConv, currentUser?.id);
      if (conversation?.id) {
        setConversations((prev) => {
          const filtered = prev.filter((c) => c.id !== conversation.id);
          return [conversation, ...filtered];
        });
        openChat(conversation.id);
      }
      navigate("/app");
    } catch (err) {
      toast.showToast(
        err?.message || "Could not open direct conversation.",
        "error",
      );
    } finally {
      setItemBusy(key, false);
    }
  }


  async function handleSendRequest(user) {
    const key = `req-${user.id}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      const res = await sendFriendRequest(user.id);
      toast.showToast(
        res?.detail ||
          (res?.status === "accepted"
            ? `You and @${user.username} are now friends!`
            : `Friend request sent to @${user.username}.`),
        "success",
      );
      await Promise.all([loadAll(), refreshSearchIfActive()]);
    } catch (err) {
      toast.showToast(
        err?.message || "Could not send friend request.",
        "error",
      );
    } finally {
      setItemBusy(key, false);
    }
  }

  async function handleAccept(requestId, username) {
    const key = `acc-${requestId}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      await acceptFriendRequest(requestId);
      toast.showToast(
        `Accepted friend request${username ? ` from @${username}` : ""}.`,
        "success",
      );
      await Promise.all([loadAll(), refreshSearchIfActive()]);
    } catch (err) {
      toast.showToast(err?.message || "Could not accept request.", "error");
    } finally {
      setItemBusy(key, false);
    }
  }

  async function handleReject(requestId) {
    const key = `rej-${requestId}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      await rejectFriendRequest(requestId);
      toast.showToast("Friend request declined.", "info");
      await Promise.all([loadAll(), refreshSearchIfActive()]);
    } catch (err) {
      toast.showToast(err?.message || "Could not decline request.", "error");
    } finally {
      setItemBusy(key, false);
    }
  }

  async function handleCancel(requestId) {
    const key = `can-${requestId}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      await cancelFriendRequest(requestId);
      toast.showToast("Friend request cancelled.", "info");
      await Promise.all([loadAll(), refreshSearchIfActive()]);
    } catch (err) {
      toast.showToast(err?.message || "Could not cancel request.", "error");
    } finally {
      setItemBusy(key, false);
    }
  }
  // ==============================================================
  //                      still comimg back
  // ==============================================================
  async function handleRemoveFriend(user) {
    const key = `rem-${user.id}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      await removeFriend(user.id);
      toast.showToast(`Removed @${user.username} from friends.`, "info");
      await Promise.all([loadAll(), refreshSearchIfActive()]);
    } catch (err) {
      toast.showToast(err?.message || "Could not remove friend.", "error");
    } finally {
      setItemBusy(key, false);
    }
  }

  async function handleBlock(user) {
    const key = `blk-${user.id}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      await blockUser(user.id);
      toast.showToast(`Blocked @${user.username}.`, "info");
      await Promise.all([loadAll(), refreshSearchIfActive()]);
    } catch (err) {
      toast.showToast(err?.message || "Could not block user.", "error");
    } finally {
      setItemBusy(key, false);
    }
  }

  async function handleUnblock(user) {
    const key = `ublk-${user.id}`;
    if (busyIds[key]) return;
    setItemBusy(key, true);
    try {
      await unblockUser(user.id);
      toast.showToast(`Unblocked @${user.username}.`, "success");
      await loadAll();
    } catch (err) {
      toast.showToast(err?.message || "Could not unblock user.", "error");
    } finally {
      setItemBusy(key, false);
    }
  }

  const counts = {
    friends: friends.length,
    incoming: incoming.length,
    outgoing: outgoing.length,
    blocked: blocked.length,
  };

  return (
    <WorkspacePage
      title="Friends & people"
      subtitle="Find people on Chatterly, manage requests, and start conversations"
      active="/app/contacts"
      actions={
        <button
          type="button"
          className="primary-action"
          onClick={() => setDiscoveryOpen(true)}
        >
          <BookUser size={15} /> Find from contacts
        </button>
      }
    >
      {/* Global User Search */}
      <div className="friends-search-bar">
        <label className="workspace-search friends-search-input">
          <Search size={17} />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => handleSearchInputChange(e.target.value)}
            placeholder="Search by username, name, email, or phone..."
            aria-label="Search users on Chatterly"
          />
          {searchQuery && (
            <button
              type="button"
              className="friends-clear-btn"
              onClick={() => handleSearchInputChange("")}
              aria-label="Clear search"
            >
              <X size={15} />
            </button>
          )}
        </label>
        {trimmedSearch.length === 1 && (
          <small className="friends-search-hint">
            Type at least 2 characters to search users across Chatterly.
          </small>
        )}
      </div>

      {/* Search Results View */}
      {isSearchingMode ? (
        <section aria-label="User search results">
          <div className="friends-section-head">
            <h2>Search results for “{trimmedSearch}”</h2>
            <button
              type="button"
              className="secondary-action"
              onClick={() => setSearchQuery("")}
            >
              Back to my friends
            </button>
          </div>

          {searching && (
            <div className="workspace-card">
              <LoadingSkeleton rows={3} />
            </div>
          )}

          {!searching && searchError && (
            <div className="workspace-card">
              <ErrorState
                title="Search failed"
                message={searchError}
                onRetry={refreshSearchIfActive}
              />
            </div>
          )}

          {!searching && !searchError && searchResults.length === 0 && (
            <div className="workspace-card">
              <EmptyState
                icon={<Search size={24} />}
                title="No matching users found"
                message="Try searching with a different username, full name, or verified contact."
              />
            </div>
          )}

          {!searching && !searchError && searchResults.length > 0 && (
            <div className="friends-grid">
              {searchResults.map((person) => {
                const status = person.relationship_status;
                const incomingReqId =
                  person.request_id || incomingByUserId.get(person.id);
                const outgoingReqId =
                  person.request_id || outgoingByUserId.get(person.id);

                return (
                  <article
                    className="workspace-card friend-card"
                    key={person.id}
                  >
                    <div className="friend-card-top">
                      <Avatar
                        name={person.displayName}
                        src={person.profile_picture}
                        size="lg"
                        online={person.is_online}
                      />
                      <div className="friend-card-title">
                        <div className="friend-name-line">
                          <h3>{person.displayName}</h3>
                          <RelationshipBadge status={status} />
                        </div>
                        <PrivacyFilteredMeta user={person} />
                      </div>
                    </div>

                    <div className="friend-card-actions">
                      {status === "friends" && (
                        <button
                          type="button"
                          className="primary-action"
                          disabled={busyIds[`chat-${person.id}`]}
                          onClick={() => handleStartChat(person)}
                        >
                          <MessageCircle size={15} /> Message
                        </button>
                      )}

                      {status === "none" && (
                        <button
                          type="button"
                          className="primary-action"
                          disabled={busyIds[`req-${person.id}`]}
                          onClick={() => handleSendRequest(person)}
                        >
                          <UserPlus size={15} />
                          {busyIds[`req-${person.id}`]
                            ? "Sending…"
                            : "Add friend"}
                        </button>
                      )}

                      {status === "incoming_pending" && incomingReqId && (
                        <>
                          <button
                            type="button"
                            className="primary-action"
                            disabled={busyIds[`acc-${incomingReqId}`]}
                            onClick={() =>
                              handleAccept(incomingReqId, person.username)
                            }
                          >
                            <Check size={15} /> Accept
                          </button>
                          <button
                            type="button"
                            className="secondary-action"
                            disabled={busyIds[`rej-${incomingReqId}`]}
                            onClick={() => handleReject(incomingReqId)}
                          >
                            <X size={15} /> Decline
                          </button>
                        </>
                      )}

                      {status === "outgoing_pending" && outgoingReqId && (
                        <button
                          type="button"
                          className="secondary-action"
                          disabled={busyIds[`can-${outgoingReqId}`]}
                          onClick={() => handleCancel(outgoingReqId)}
                        >
                          <X size={15} /> Cancel request
                        </button>
                      )}

                      <button
                        type="button"
                        className="secondary-action friend-danger-btn"
                        disabled={busyIds[`blk-${person.id}`]}
                        onClick={() => handleBlock(person)}
                        title="Block user"
                      >
                        <Ban size={15} /> Block
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        /* Tabs View: Friends, Incoming, Outgoing, Blocked */
        <>
          <div className="friends-tabs" role="tablist" aria-label="Connections">
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              const count = counts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`friends-tab ${active ? "is-active" : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  {count > 0 && (
                    <span
                      className={`friends-tab-badge ${tab.id === "incoming" ? "is-highlight" : ""}`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {loading && (
            <div className="workspace-card">
              <LoadingSkeleton rows={4} />
            </div>
          )}

          {!loading && loadError && (
            <div className="workspace-card">
              <ErrorState
                title="Could not load connections"
                message={loadError}
                onRetry={loadAll}
              />
            </div>
          )}

          {/* Tab 1: Friends List */}
          {!loading &&
            !loadError &&
            activeTab === "friends" &&
            (friends.length === 0 ? (
              <div className="workspace-card">
                <EmptyState
                  icon={<Users size={26} />}
                  title="No friends yet"
                  message="Search by username, name, email, or phone above to send your first friend request."
                />
              </div>
            ) : (
              <div className="friends-grid">
                {friends.map((friend) => (
                  <article
                    className="workspace-card friend-card"
                    key={friend.id}
                  >
                    <div className="friend-card-top">
                      <Avatar
                        name={friend.displayName}
                        src={friend.profile_picture}
                        size="lg"
                        online={friend.is_online}
                      />
                      <div className="friend-card-title">
                        <h3>{friend.displayName}</h3>
                        <PrivacyFilteredMeta user={friend} />
                      </div>
                    </div>

                    <div className="friend-card-actions">
                      <button
                        type="button"
                        className="primary-action"
                        disabled={busyIds[`chat-${friend.id}`]}
                        onClick={() => handleStartChat(friend)}
                      >
                        <MessageCircle size={15} /> Message
                      </button>

                      <button
                        type="button"
                        className="secondary-action"
                        disabled={busyIds[`rem-${friend.id}`]}
                        onClick={() => handleRemoveFriend(friend)}
                        title="Remove friend"
                      >
                        <UserMinus size={15} /> Remove
                      </button>

                      <button
                        type="button"
                        className="secondary-action friend-danger-btn"
                        disabled={busyIds[`blk-${friend.id}`]}
                        onClick={() => handleBlock(friend)}
                        title="Block user"
                      >
                        <Ban size={15} /> Block
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ))}

          {/* Tab 2: Incoming Friend Requests */}
          {!loading &&
            !loadError &&
            activeTab === "incoming" &&
            (incoming.length === 0 ? (
              <div className="workspace-card">
                <EmptyState
                  icon={<UserPlus size={26} />}
                  title="No incoming friend requests"
                  message="When someone sends you a friend request, it will appear here."
                />
              </div>
            ) : (
              <div className="friends-grid">
                {incoming.map((req) => (
                  <article className="workspace-card friend-card" key={req.id}>
                    <div className="friend-card-top">
                      <Avatar
                        name={req.user.displayName}
                        src={req.user.profile_picture}
                        size="lg"
                        online={req.user.is_online}
                      />
                      <div className="friend-card-title">
                        <h3>{req.user.displayName}</h3>
                        <PrivacyFilteredMeta user={req.user} />
                      </div>
                    </div>

                    <div className="friend-card-actions">
                      <button
                        type="button"
                        className="primary-action"
                        disabled={busyIds[`acc-${req.id}`]}
                        onClick={() => handleAccept(req.id, req.user.username)}
                      >
                        <Check size={15} /> Accept
                      </button>
                      <button
                        type="button"
                        className="secondary-action"
                        disabled={busyIds[`rej-${req.id}`]}
                        onClick={() => handleReject(req.id)}
                      >
                        <X size={15} /> Decline
                      </button>
                      <button
                        type="button"
                        className="secondary-action friend-danger-btn"
                        disabled={busyIds[`blk-${req.user.id}`]}
                        onClick={() => handleBlock(req.user)}
                      >
                        <Ban size={15} /> Block
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ))}

          {/* Tab 3: Outgoing Friend Requests */}
          {!loading &&
            !loadError &&
            activeTab === "outgoing" &&
            (outgoing.length === 0 ? (
              <div className="workspace-card">
                <EmptyState
                  icon={<Clock size={26} />}
                  title="No sent requests"
                  message="Pending friend requests you have sent to others will appear here."
                />
              </div>
            ) : (
              <div className="friends-grid">
                {outgoing.map((req) => (
                  <article className="workspace-card friend-card" key={req.id}>
                    <div className="friend-card-top">
                      <Avatar
                        name={req.user.displayName}
                        src={req.user.profile_picture}
                        size="lg"
                        online={req.user.is_online}
                      />
                      <div className="friend-card-title">
                        <div className="friend-name-line">
                          <h3>{req.user.displayName}</h3>
                          <RelationshipBadge status="outgoing_pending" />
                        </div>
                        <PrivacyFilteredMeta user={req.user} />
                      </div>
                    </div>

                    <div className="friend-card-actions">
                      <button
                        type="button"
                        className="secondary-action"
                        disabled={busyIds[`can-${req.id}`]}
                        onClick={() => handleCancel(req.id)}
                      >
                        <X size={15} /> Cancel request
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ))}

          {/* Tab 4: Blocked Users */}
          {!loading &&
            !loadError &&
            activeTab === "blocked" &&
            (blocked.length === 0 ? (
              <div className="workspace-card">
                <EmptyState
                  icon={<ShieldBan size={26} />}
                  title="No blocked users"
                  message="People you block cannot message you, view your profile, or find you in search."
                />
              </div>
            ) : (
              <div className="friends-grid">
                {blocked.map((entry) => (
                  <article
                    className="workspace-card friend-card"
                    key={entry.blockId || entry.user.id}
                  >
                    <div className="friend-card-top">
                      <Avatar
                        name={entry.user.displayName}
                        src={entry.user.profile_picture}
                        size="lg"
                      />
                      <div className="friend-card-title">
                        <h3>{entry.user.displayName}</h3>
                        <span className="friends-username">
                          @{entry.user.username}
                        </span>
                      </div>
                    </div>

                    <div className="friend-card-actions">
                      <button
                        type="button"
                        className="secondary-action"
                        disabled={busyIds[`ublk-${entry.user.id}`]}
                        onClick={() => handleUnblock(entry.user)}
                      >
                        Unblock
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ))}
        </>
      )}
      <ContactDiscoveryModal
        open={discoveryOpen}
        onClose={() => setDiscoveryOpen(false)}
        onActionSuccess={loadAll}
        onStartChat={handleStartChat}
        incomingByUserId={incomingByUserId}
        outgoingByUserId={outgoingByUserId}
      />

    </WorkspacePage>
  );
}
