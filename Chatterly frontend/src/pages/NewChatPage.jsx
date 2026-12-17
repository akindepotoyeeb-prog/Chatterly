// import { useEffect, useMemo, useState } from "react";
// import { useNavigate } from "react-router-dom";
// import {
//   Camera,
//   Check,
//   MessageCircle,
//   Search,
//   UserPlus,
//   Users,
// } from "lucide-react";
// import WorkspacePage from "./WorkspacePage.jsx";
// import Avatar from "../components/common/Avatar.jsx";
// import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
// import ErrorState from "../components/common/ErrorState.jsx";
// import EmptyState from "../components/common/EmptyState.jsx";
// import { useAuth } from "../context/AuthContext.jsx";
// import { useChatUI } from "../context/ChatContext.jsx";
// import { useToast } from "../context/ToastContext.jsx";
// import { getFriends } from "../services/friendService.js";
// import {
//   createGroupConversation,
//   createOrGetDirectConversation,
// } from "../services/chatService.js";

// export default function NewChatPage() {
//   const navigate = useNavigate();
//   const { user } = useAuth();
//   const { openChat } = useChatUI();
//   const toast = useToast();

//   const [mode, setMode] = useState("direct"); // "direct" | "group"
//   const [friends, setFriends] = useState([]);
//   const [loading, setLoading] = useState(true);
//   const [error, setError] = useState("");
//   const [query, setQuery] = useState("");

//   // Group creation state
//   const [groupTitle, setGroupTitle] = useState("");
//   const [groupDescription, setGroupDescription] = useState("");
//   const [groupAvatar, setGroupAvatar] = useState(null);
//   const [groupAvatarPreview, setGroupAvatarPreview] = useState("");
//   const [selectedMemberIds, setSelectedMemberIds] = useState([]);
//   const [submitting, setSubmitting] = useState(false);

//   useEffect(() => {
//     let cancelled = false;
//     setLoading(true);
//     getFriends()
//       .then((list) => {
//         if (!cancelled) setFriends(list);
//       })
//       .catch((err) => {
//         if (!cancelled) {
//           setError(err?.message || "Unable to load your friends list.");
//         }
//       })
//       .finally(() => {
//         if (!cancelled) setLoading(false);
//       });
//     return () => {
//       cancelled = true;
//     };
//   }, []);

//   useEffect(() => {
//     return () => {
//       if (groupAvatarPreview && groupAvatarPreview.startsWith("blob:")) {
//         URL.revokeObjectURL(groupAvatarPreview);
//       }
//     };
//   }, [groupAvatarPreview]);

//   const filteredFriends = useMemo(() => {
//     const q = query.trim().toLowerCase();
//     if (!q) return friends;
//     return friends.filter((f) =>
//       `${f.displayName} ${f.username} ${f.email || ""}`
//         .toLowerCase()
//         .includes(q),
//     );
//   }, [friends, query]);

//   function toggleMember(id) {
//     setSelectedMemberIds((prev) =>
//       prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
//     );
//   }

//   function handleAvatarSelect(event) {
//     const file = event.target.files?.[0];
//     if (!file) return;
//     if (!file.type.startsWith("image/")) {
//       toast.showToast("Please select a valid image file.", "error");
//       return;
//     }
//     setGroupAvatar(file);
//     setGroupAvatarPreview(URL.createObjectURL(file));
//   }

//   async function handleStartDirect(friend) {
//     if (submitting) return;
//     setSubmitting(true);
//     try {
//       const conv = await createOrGetDirectConversation(friend.id, user?.id);
//       if (conv?.id) openChat(conv.id);
//       navigate("/app");
//     } catch (err) {
//       toast.showToast(
//         err?.message || "Could not start direct conversation.",
//         "error",
//       );
//     } finally {
//       setSubmitting(false);
//     }
//   }

//   async function handleCreateGroup(event) {
//     event.preventDefault();
//     if (submitting) return;

//     const cleanTitle = groupTitle.trim();
//     if (!cleanTitle) {
//       toast.showToast("Enter a group name.", "error");
//       return;
//     }
//     if (selectedMemberIds.length === 0) {
//       toast.showToast("Select at least one friend to add to the group.", "error");
//       return;
//     }

//     setSubmitting(true);
//     try {
//       const conv = await createGroupConversation(
//         {
//           title: cleanTitle,
//           description: groupDescription.trim(),
//           member_ids: selectedMemberIds,
//           avatar: groupAvatar,
//         },
//         user?.id,
//       );
//       toast.showToast(`Group "${cleanTitle}" created.`, "success");
//       if (conv?.id) openChat(conv.id);
//       navigate("/app");
//     } catch (err) {
//       toast.showToast(err?.message || "Could not create group.", "error");
//     } finally {
//       setSubmitting(false);
//     }
//   }

//   return (
//     <WorkspacePage
//       title="New conversation"
//       subtitle="Start a 1-to-1 chat or create a group with your friends"
//       actions={
//         <button
//           type="button"
//           className="secondary-action"
//           onClick={() => navigate("/app/contacts")}
//         >
//           <UserPlus size={15} /> Find friends
//         </button>
//       }
//     >
//       <div className="friends-tabs" role="tablist">
//         <button
//           type="button"
//           role="tab"
//           aria-selected={mode === "direct"}
//           className={`friends-tab ${mode === "direct" ? "is-active" : ""}`}
//           onClick={() => setMode("direct")}
//         >
//           <MessageCircle size={15} /> Direct message
//         </button>
//         <button
//           type="button"
//           role="tab"
//           aria-selected={mode === "group"}
//           className={`friends-tab ${mode === "group" ? "is-active" : ""}`}
//           onClick={() => setMode("group")}
//         >
//           <Users size={15} /> New group chat
//         </button>
//       </div>

//       {loading && (
//         <div className="workspace-card">
//           <LoadingSkeleton rows={4} />
//         </div>
//       )}

//       {!loading && error && (
//         <div className="workspace-card">
//           <ErrorState title="Could not load friends" message={error} />
//         </div>
//       )}

//       {!loading && !error && friends.length === 0 && (
//         <div className="workspace-card">
//           <EmptyState
//             icon={<Users size={26} />}
//             title="Add a friend first"
//             message="Conversations can only be started with accepted friends. Search for people on the Friends page to connect."
//             action={
//               <button
//                 type="button"
//                 className="primary-action"
//                 onClick={() => navigate("/app/contacts")}
//               >
//                 <UserPlus size={15} /> Find people
//               </button>
//             }
//           />
//         </div>
//       )}

//       {!loading && !error && friends.length > 0 && mode === "direct" && (
//         <>
//           <label className="workspace-search">
//             <Search size={17} />
//             <input
//               type="search"
//               value={query}
//               onChange={(e) => setQuery(e.target.value)}
//               placeholder="Filter accepted friends…"
//             />
//           </label>

//           <div className="workspace-card new-chat-list">
//             {filteredFriends.map((friend) => (
//               <button
//                 key={friend.id}
//                 type="button"
//                 className="new-chat-contact"
//                 disabled={submitting}
//                 onClick={() => handleStartDirect(friend)}
//               >
//                 <Avatar
//                   name={friend.displayName}
//                   src={friend.profile_picture}
//                   size="md"
//                   online={friend.is_online}
//                 />
//                 <span>
//                   <strong>{friend.displayName}</strong>
//                   <small>
//                     @{friend.username}
//                     {friend.about ? ` · ${friend.about}` : ""}
//                   </small>
//                 </span>
//                 <MessageCircle size={18} />
//               </button>
//             ))}
//             {filteredFriends.length === 0 && (
//               <p className="discovery-empty-text" style={{ padding: "14px 0" }}>
//                 No friends match “{query}”.
//               </p>
//             )}
//           </div>
//         </>
//       )}

//       {!loading && !error && friends.length > 0 && mode === "group" && (
//         <form
//           className="workspace-card profile-form-card"
//           onSubmit={handleCreateGroup}
//         >
//           <div className="new-group-top-row">
//             <label className="new-group-avatar-picker" title="Upload group photo">
//               <Avatar
//                 name={groupTitle || "Group"}
//                 src={groupAvatarPreview || null}
//                 size="lg"
//               />
//               <span className="new-group-camera-badge">
//                 <Camera size={13} />
//               </span>
//               <input
//                 type="file"
//                 accept="image/*"
//                 className="sr-only"
//                 onChange={handleAvatarSelect}
//               />
//             </label>

//             <div style={{ flex: 1, display: "grid", gap: "10px" }}>
//               <label>
//                 Group name
//                 <input
//                   type="text"
//                   value={groupTitle}
//                   onChange={(e) => setGroupTitle(e.target.value)}
//                   placeholder="e.g. Project Launch Team"
//                   maxLength={120}
//                   required
//                 />
//               </label>

//               <label>
//                 Description (optional)
//                 <input
//                   type="text"
//                   value={groupDescription}
//                   onChange={(e) => setGroupDescription(e.target.value)}
//                   placeholder="What is this group about?"
//                   maxLength={300}
//                 />
//               </label>
//             </div>
//           </div>

//           <div className="new-group-members-head">
//             <strong>
//               Select members ({selectedMemberIds.length} selected)
//             </strong>
//           </div>

//           <div className="new-group-member-list">
//             {friends.map((friend) => {
//               const checked = selectedMemberIds.includes(friend.id);
//               return (
//                 <button
//                   key={friend.id}
//                   type="button"
//                   className={`new-group-member-item ${checked ? "is-selected" : ""}`}
//                   onClick={() => toggleMember(friend.id)}
//                 >
//                   <Avatar
//                     name={friend.displayName}
//                     src={friend.profile_picture}
//                     size="sm"
//                     online={friend.is_online}
//                   />
//                   <span className="new-group-member-copy">
//                     <strong>{friend.displayName}</strong>
//                     <small>@{friend.username}</small>
//                   </span>
//                   <span className="new-group-check" aria-hidden="true">
//                     {checked && <Check size={13} />}
//                   </span>
//                 </button>
//               );
//             })}
//           </div>

//           <div className="profile-form-actions">
//             <button
//               type="button"
//               className="secondary-action"
//               onClick={() => navigate("/app")}
//               disabled={submitting}
//             >
//               Cancel
//             </button>
//             <button
//               type="submit"
//               className="primary-action"
//               disabled={
//                 submitting ||
//                 !groupTitle.trim() ||
//                 selectedMemberIds.length === 0
//               }
//             >
//               <Users size={15} />
//               {submitting ? "Creating group…" : "Create group"}
//             </button>
//           </div>
//         </form>
//       )}
//     </WorkspacePage>
//   );
// }



import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Camera,
  Check,
  MessageCircle,
  Search,
  UserPlus,
  Users,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import Avatar from "../components/common/Avatar.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import EmptyState from "../components/common/EmptyState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useChatUI } from "../context/ChatContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { getFriends } from "../services/friendService.js";
import {
  createGroupConversation,
  createOrGetDirectConversation,
} from "../services/chatService.js";

export default function NewChatPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { openChat } = useChatUI();
  const toast = useToast();

  const [mode, setMode] = useState("direct");
  const [friends, setFriends] = useState();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  const [groupTitle, setGroupTitle] = useState("");
  const [groupDescription, setGroupDescription] = useState("");
  const [groupAvatar, setGroupAvatar] = useState(null);
  const [groupAvatarPreview, setGroupAvatarPreview] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getFriends()
      .then((list) => {
        if (!cancelled) setFriends(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || "Unable to load your friends list.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  },);

  useEffect(() => {
    return () => {
      if (groupAvatarPreview && groupAvatarPreview.startsWith("blob:")) {
        URL.revokeObjectURL(groupAvatarPreview);
      }
    };
  }, [groupAvatarPreview]);

  const filteredFriends = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter((f) =>
      `${f.displayName} ${f.username} ${f.email || ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [friends, query]);

  function toggleMember(id) {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function handleAvatarSelect(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.showToast("Please select a valid image file.", "error");
      return;
    }
    setGroupAvatar(file);
    setGroupAvatarPreview(URL.createObjectURL(file));
  }

  async function handleStartDirect(friend) {
    if (submitting) return;
    setSubmitting(true);
    try {
      const conv = await createOrGetDirectConversation(friend.id, user?.id);
      if (conv?.id) openChat(conv.id);
      navigate("/app");
    } catch (err) {
      toast.showToast(
        err?.message || "Could not start direct conversation.",
        "error",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateGroup(event) {
    event.preventDefault();
    if (submitting) return;

    const cleanTitle = groupTitle.trim();
    if (!cleanTitle) {
      toast.showToast("Enter a group name.", "error");
      return;
    }
    if (selectedMemberIds.length === 0) {
      toast.showToast("Select at least one friend to add to the group.", "error");
      return;
    }

    setSubmitting(true);
    try {
      const conv = await createGroupConversation(
        {
          title: cleanTitle,
          description: groupDescription.trim(),
          member_ids: selectedMemberIds,
          avatar: groupAvatar,
        },
        user?.id,
      );
      toast.showToast(`Group "${cleanTitle}" created.`, "success");
      if (conv?.id) openChat(conv.id);
      navigate("/app");
    } catch (err) {
      toast.showToast(err?.message || "Could not create group.", "error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <WorkspacePage
      title="New conversation"
      subtitle="Start a 1-to-1 chat or create a group with your friends"
      actions={
        <button
          type="button"
          className="secondary-action"
          onClick={() => navigate("/app/contacts")}
        >
          <UserPlus size={15} /> Find friends
        </button>
      }
    >
      <div className="friends-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "direct"}
          className={`friends-tab ${mode === "direct" ? "is-active" : ""}`}
          onClick={() => setMode("direct")}
        >
          <MessageCircle size={15} /> Direct message
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "group"}
          className={`friends-tab ${mode === "group" ? "is-active" : ""}`}
          onClick={() => setMode("group")}
        >
          <Users size={15} /> New group chat
        </button>
      </div>

      {loading && (
        <div className="workspace-card">
          <LoadingSkeleton rows={4} />
        </div>
      )}

      {!loading && error && (
        <div className="workspace-card">
          <ErrorState title="Could not load friends" message={error} />
        </div>
      )}

      {!loading && !error && friends.length === 0 && (
        <div className="workspace-card">
          <EmptyState
            icon={<Users size={26} />}
            title="Add a friend first"
            message="Conversations can only be started with accepted friends. Search for people on the Friends page to connect."
            action={
              <button
                type="button"
                className="primary-action"
                onClick={() => navigate("/app/contacts")}
              >
                <UserPlus size={15} /> Find people
              </button>
            }
          />
        </div>
      )}

      {!loading && !error && friends.length > 0 && mode === "direct" && (
        <>
          <label className="workspace-search">
            <Search size={17} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter accepted friends…"
            />
          </label>

          <div className="workspace-card new-chat-list">
            {filteredFriends.map((friend) => (
              <button
                key={friend.id}
                type="button"
                className="new-chat-contact"
                disabled={submitting}
                onClick={() => handleStartDirect(friend)}
              >
                <Avatar
                  name={friend.displayName}
                  src={friend.profile_picture}
                  size="md"
                  online={friend.is_online}
                />
                <span>
                  <strong>{friend.displayName}</strong>
                  <small>
                    @{friend.username}
                    {friend.about ? ` · ${friend.about}` : ""}
                  </small>
                </span>
                <MessageCircle size={18} />
              </button>
            ))}
            {filteredFriends.length === 0 && (
              <p className="discovery-empty-text" style={{ padding: "14px 0" }}>
                No friends match “{query}”.
              </p>
            )}
          </div>
        </>
      )}

      {!loading && !error && friends.length > 0 && mode === "group" && (
        <form
          className="workspace-card profile-form-card"
          onSubmit={handleCreateGroup}
        >
          <div className="new-group-top-row">
            <label className="new-group-avatar-picker" title="Upload group photo">
              <Avatar
                name={groupTitle || "Group"}
                src={groupAvatarPreview || null}
                size="lg"
              />
              <span className="new-group-camera-badge">
                <Camera size={13} />
              </span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={handleAvatarSelect}
              />
            </label>

            <div style={{ flex: 1, display: "grid", gap: "10px" }}>
              <label>
                Group name
                <input
                  type="text"
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="e.g. Project Launch Team"
                  maxLength={120}
                  required
                />
              </label>

              <label>
                Description (optional)
                <input
                  type="text"
                  value={groupDescription}
                  onChange={(e) => setGroupDescription(e.target.value)}
                  placeholder="What is this group about?"
                  maxLength={300}
                />
              </label>
            </div>
          </div>

          <div className="new-group-members-head">
            <strong>
              Select members ({selectedMemberIds.length} selected)
            </strong>
          </div>

          <div className="new-group-member-list">
            {friends.map((friend) => {
              const checked = selectedMemberIds.includes(friend.id);
              return (
                <button
                  key={friend.id}
                  type="button"
                  className={`new-group-member-item ${checked ? "is-selected" : ""}`}
                  onClick={() => toggleMember(friend.id)}
                >
                  <Avatar
                    name={friend.displayName}
                    src={friend.profile_picture}
                    size="sm"
                    online={friend.is_online}
                  />
                  <span className="new-group-member-copy">
                    <strong>{friend.displayName}</strong>
                    <small>@{friend.username}</small>
                  </span>
                  <span className="new-group-check" aria-hidden="true">
                    {checked && <Check size={13} />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="profile-form-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={() => navigate("/app")}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary-action"
              disabled={
                submitting ||
                !groupTitle.trim() ||
                selectedMemberIds.length === 0
              }
            >
              <Users size={15} />
              {submitting ? "Creating group…" : "Create group"}
            </button>
          </div>
        </form>
      )}
    </WorkspacePage>
  );
}

