// import { useCallback, useEffect, useState } from "react";
// import {
//   Activity,
//   AtSign,
//   Clock,
//   Eye,
//   Image,
//   Info,
//   Mail,
//   Phone,
//   RotateCcw,
//   Save,
//   Search,
//   ShieldCheck,
//   UserPlus,
//   Users,
//   Lock,
//   Globe,
// } from "lucide-react";
// import WorkspacePage from "./WorkspacePage.jsx";
// import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
// import ErrorState from "../components/common/ErrorState.jsx";
// import { useToast } from "../context/ToastContext.jsx";
// import {
//   getPrivacySettings,
//   updatePrivacySettings,
// } from "../services/profileService.js";

// const VISIBILITY_OPTIONS = [
//   { value: "everyone", label: "Everyone", Icon: Globe },
//   { value: "friends", label: "Friends", Icon: Users },
//   { value: "nobody", label: "Nobody", Icon: Lock },
// ];

// const VISIBILITY_FIELDS = [
//   {
//     key: "profile_photo_visibility",
//     title: "Profile photo",
//     description: "Choose who can view your profile avatar across Chatterly.",
//     Icon: Image,
//   },
//   {
//     key: "about_visibility",
//     title: "About & bio",
//     description: "Control who sees your status line and profile bio.",
//     Icon: Info,
//   },
//   {
//     key: "email_visibility",
//     title: "Email address",
//     description: "Restrict who can see your email on your profile card.",
//     Icon: Mail,
//   },
//   {
//     key: "phone_visibility",
//     title: "Phone number",
//     description: "Restrict who can view your verified phone number.",
//     Icon: Phone,
//   },
//   {
//     key: "online_status_visibility",
//     title: "Online status",
//     description: "Show or hide your live green active indicator.",
//     Icon: Activity,
//   },
//   {
//     key: "last_seen_visibility",
//     title: "Last seen timestamp",
//     description: "Control who sees when you were last active.",
//     Icon: Clock,
//   },
// ];

// const DISCOVERY_TOGGLES = [
//   {
//     key: "allow_friend_requests",
//     title: "Allow friend requests",
//     description:
//       "Let other Chatterly users send you incoming friend requests.",
//     Icon: UserPlus,
//   },
//   {
//     key: "allow_email_discovery",
//     title: "Discoverable by email",
//     description:
//       "Allow contacts who already have your email address to find your account.",
//     Icon: AtSign,
//   },
//   {
//     key: "allow_phone_discovery",
//     title: "Discoverable by phone number",
//     description:
//       "Allow contacts who have your phone number in their address book to find you.",
//     Icon: Search,
//   },
// ];

// export default function PrivacyPage() {
//   const toast = useToast();

//   const [savedSettings, setSavedSettings] = useState(null);
//   const [form, setForm] = useState(null);
//   const [loading, setLoading] = useState(true);
//   const [loadError, setLoadError] = useState("");
//   const [saving, setSaving] = useState(false);

//   const loadPrivacy = useCallback(async () => {
//     setLoading(true);
//     setLoadError("");
//     try {
//       const data = await getPrivacySettings();
//       setSavedSettings(data);
//       setForm(data);
//     } catch (err) {
//       setLoadError(err?.message || "Unable to load privacy settings.");
//     } finally {
//       setLoading(false);
//     }
//   }, []);

//   useEffect(() => {
//     void loadPrivacy();
//   }, [loadPrivacy]);

//   const isDirty =
//     Boolean(savedSettings && form) &&
//     [...VISIBILITY_FIELDS, ...DISCOVERY_TOGGLES].some(
//       ({ key }) => form[key] !== savedSettings[key],
//     );

//   function setField(key, value) {
//     setForm((prev) => ({ ...prev, [key]: value }));
//   }

//   function handleReset() {
//     if (savedSettings) setForm(savedSettings);
//   }

//   async function handleSave(event) {
//     event?.preventDefault();
//     if (!form || saving || !isDirty) return;

//     const patch = {};
//     for (const { key } of [...VISIBILITY_FIELDS, ...DISCOVERY_TOGGLES]) {
//       if (form[key] !== savedSettings[key]) {
//         patch[key] = form[key];
//       }
//     }

//     setSaving(true);
//     try {
//       const updated = await updatePrivacySettings(patch);
//       setSavedSettings(updated);
//       setForm(updated);
//       toast.showToast("Privacy settings saved.", "success");
//     } catch (err) {
//       toast.showToast(
//         err?.message || "Could not update privacy settings.",
//         "error",
//       );
//     } finally {
//       setSaving(false);
//     }
//   }

//   return (
//     <WorkspacePage
//       title="Privacy & visibility"
//       subtitle="Control who can see your details and discover you on Chatterly"
//       active="/app/privacy"
//       actions={
//         !loading &&
//         !loadError && (
//           <div className="privacy-header-actions">
//             {isDirty && (
//               <button
//                 type="button"
//                 className="secondary-action"
//                 onClick={handleReset}
//                 disabled={saving}
//               >
//                 <RotateCcw size={15} /> Reset
//               </button>
//             )}
//             <button
//               type="button"
//               className="primary-action"
//               onClick={handleSave}
//               disabled={saving || !isDirty}
//             >
//               <Save size={15} />
//               {saving ? "Saving…" : "Save changes"}
//             </button>
//           </div>
//         )
//       }
//     >
//       {loading && (
//         <div className="workspace-card">
//           <LoadingSkeleton rows={6} />
//         </div>
//       )}

//       {!loading && loadError && (
//         <div className="workspace-card">
//           <ErrorState
//             title="Could not load privacy settings"
//             message={loadError}
//             onRetry={loadPrivacy}
//           />
//         </div>
//       )}

//       {!loading && !loadError && form && (
//         <form className="privacy-page-stack" onSubmit={handleSave}>
//           <div className="privacy-banner">
//             <ShieldCheck size={22} />
//             <div>
//               <strong>Server-enforced privacy</strong>
//               <p>
//                 Your username is always visible so people can identify you,
//                 while all visibility and discovery rules below are enforced by
//                 the backend across profiles, search, and chats.
//               </p>
//             </div>
//             {isDirty && (
//               <span className="profile-dirty-badge">Unsaved changes</span>
//             )}
//           </div>

//           {/* Section 1: Granular Visibility Controls */}
//           <section className="workspace-card privacy-card">
//             <div className="privacy-card-head">
//               <h2>
//                 <Eye size={17} /> Profile &amp; activity visibility
//               </h2>
//               <p>
//                 Select who is permitted to see each part of your profile and
//                 presence.
//               </p>
//             </div>

//             <div className="privacy-rows">
//               {VISIBILITY_FIELDS.map(({ key, title, description, Icon }) => (
//                 <div className="privacy-control-row" key={key}>
//                   <div className="privacy-control-info">
//                     <span className="privacy-control-icon" aria-hidden="true">
//                       <Icon size={16} />
//                     </span>
//                     <div>
//                       <strong>{title}</strong>
//                       <small>{description}</small>
//                     </div>
//                   </div>

//                   <div
//                     className="privacy-segmented"
//                     role="radiogroup"
//                     aria-label={title}
//                   >
//                     {VISIBILITY_OPTIONS.map((opt) => {
//                       const active = form[key] === opt.value;
//                       const OptIcon = opt.Icon;
//                       return (
//                         <button
//                           key={opt.value}
//                           type="button"
//                           role="radio"
//                           aria-checked={active}
//                           className={`privacy-seg-btn ${active ? "is-selected" : ""}`}
//                           onClick={() => setField(key, opt.value)}
//                         >
//                           <OptIcon size={13} />
//                           <span>{opt.label}</span>
//                         </button>
//                       );
//                     })}
//                   </div>
//                 </div>
//               ))}
//             </div>
//           </section>

//           {/* Section 2: Discovery & Friend Requests */}
//           <section className="workspace-card privacy-card">
//             <div className="privacy-card-head">
//               <h2>
//                 <Search size={17} /> Discovery &amp; connection requests
//               </h2>
//               <p>
//                 Manage how people can find you and initiate new connections.
//               </p>
//             </div>

//             <div className="privacy-rows">
//               {DISCOVERY_TOGGLES.map(({ key, title, description, Icon }) => {
//                 const checked = Boolean(form[key]);
//                 return (
//                   <label className="privacy-toggle-row" key={key}>
//                     <div className="privacy-control-info">
//                       <span className="privacy-control-icon" aria-hidden="true">
//                         <Icon size={16} />
//                       </span>
//                       <div>
//                         <strong>{title}</strong>
//                         <small>{description}</small>
//                       </div>
//                     </div>

//                     <span className="privacy-switch">
//                       <input
//                         type="checkbox"
//                         checked={checked}
//                         onChange={(e) => setField(key, e.target.checked)}
//                       />
//                       <span className="privacy-switch-track" aria-hidden="true" />
//                     </span>
//                   </label>
//                 );
//               })}
//             </div>
//           </section>

//           <div className="privacy-footer-actions">
//             {isDirty && (
//               <button
//                 type="button"
//                 className="secondary-action"
//                 onClick={handleReset}
//                 disabled={saving}
//               >
//                 <RotateCcw size={15} /> Discard changes
//               </button>
//             )}
//             <button
//               type="submit"
//               className="primary-action"
//               disabled={saving || !isDirty}
//             >
//               <Save size={15} />
//               {saving ? "Saving privacy settings…" : "Save privacy settings"}
//             </button>
//           </div>
//         </form>
//       )}
//     </WorkspacePage>
//   );
// }


















import { useEffect, useState } from "react";
import {
  Activity,
  AtSign,
  Clock,
  Eye,
  Globe,
  Image,
  Info,
  Lock,
  Mail,
  Phone,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import { useToast } from "../context/ToastContext.jsx";
import {
  getPrivacySettings,
  updatePrivacySettings,
} from "../services/profileService.js";

const VISIBILITY_OPTIONS = [
  { value: "everyone", label: "Everyone", Icon: Globe },
  { value: "friends", label: "Friends", Icon: Users },
  { value: "nobody", label: "Nobody", Icon: Lock },
];

const VISIBILITY_FIELDS = [
  {
    key: "profile_photo_visibility",
    title: "Profile photo",
    description: "Choose who can view your profile avatar across Chatterly.",
    Icon: Image,
  },
  {
    key: "about_visibility",
    title: "About & bio",
    description: "Control who sees your status line and profile bio.",
    Icon: Info,
  },
  {
    key: "email_visibility",
    title: "Email address",
    description: "Restrict who can see your email on your profile card.",
    Icon: Mail,
  },
  {
    key: "phone_visibility",
    title: "Phone number",
    description: "Restrict who can view your verified phone number.",
    Icon: Phone,
  },
  {
    key: "online_status_visibility",
    title: "Online status",
    description: "Show or hide your live green active indicator.",
    Icon: Activity,
  },
  {
    key: "last_seen_visibility",
    title: "Last seen timestamp",
    description: "Control who sees when you were last active.",
    Icon: Clock,
  },
];

const DISCOVERY_TOGGLES = [
  {
    key: "allow_friend_requests",
    title: "Allow friend requests",
    description:
      "Let other Chatterly users send you incoming friend requests.",
    Icon: UserPlus,
  },
  {
    key: "allow_email_discovery",
    title: "Discoverable by email",
    description:
      "Allow contacts who already have your email address to find your account.",
    Icon: AtSign,
  },
  {
    key: "allow_phone_discovery",
    title: "Discoverable by phone number",
    description:
      "Allow contacts who have your phone number in their address book to find you.",
    Icon: Search,
  },
];

export default function PrivacyPage() {
  const toast = useToast();

  const [savedSettings, setSavedSettings] = useState(null);
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPrivacySettings()
      .then((data) => {
        if (cancelled) return;
        setSavedSettings(data);
        setForm(data);
        setLoadError("");
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err?.message || "Unable to load privacy settings.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  },);

  function handleRetryLoad() {
    setLoading(true);
    setLoadError("");
    getPrivacySettings()
      .then((data) => {
        setSavedSettings(data);
        setForm(data);
      })
      .catch((err) => {
        setLoadError(err?.message || "Unable to load privacy settings.");
      })
      .finally(() => {
        setLoading(false);
      });
  }

  const isDirty =
    Boolean(savedSettings && form) &&
    [...VISIBILITY_FIELDS, ...DISCOVERY_TOGGLES].some(
      ({ key }) => form[key] !== savedSettings[key],
    );

  function setField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleReset() {
    if (savedSettings) setForm(savedSettings);
  }

  async function handleSave(event) {
    event?.preventDefault();
    if (!form || saving || !isDirty) return;

    const patch = {};
    for (const { key } of [...VISIBILITY_FIELDS, ...DISCOVERY_TOGGLES]) {
      if (form[key] !== savedSettings[key]) {
        patch[key] = form[key];
      }
    }

    setSaving(true);
    try {
      const updated = await updatePrivacySettings(patch);
      setSavedSettings(updated);
      setForm(updated);
      toast.showToast("Privacy settings saved.", "success");
    } catch (err) {
      toast.showToast(
        err?.message || "Could not update privacy settings.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <WorkspacePage
      title="Privacy & visibility"
      subtitle="Control who can see your details and discover you on Chatterly"
      active="/app/privacy"
      actions={
        !loading &&
        !loadError && (
          <div className="privacy-header-actions">
            {isDirty && (
              <button
                type="button"
                className="secondary-action"
                onClick={handleReset}
                disabled={saving}
              >
                <RotateCcw size={15} /> Reset
              </button>
            )}
            <button
              type="button"
              className="primary-action"
              onClick={handleSave}
              disabled={saving || !isDirty}
            >
              <Save size={15} />
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        )
      }
    >
      {loading && (
        <div className="workspace-card">
          <LoadingSkeleton rows={6} />
        </div>
      )}

      {!loading && loadError && (
        <div className="workspace-card">
          <ErrorState
            title="Could not load privacy settings"
            message={loadError}
            onRetry={handleRetryLoad}
          />
        </div>
      )}

      {!loading && !loadError && form && (
        <form className="privacy-page-stack" onSubmit={handleSave}>
          <div className="privacy-banner">
            <ShieldCheck size={22} />
            <div>
              <strong>Server-enforced privacy</strong>
              <p>
                Your username is always visible so people can identify you,
                while all visibility and discovery rules below are enforced by
                the backend across profiles, search, and chats.
              </p>
            </div>
            {isDirty && (
              <span className="profile-dirty-badge">Unsaved changes</span>
            )}
          </div>

          <section className="workspace-card privacy-card">
            <div className="privacy-card-head">
              <h2>
                <Eye size={17} /> Profile &amp; activity visibility
              </h2>
              <p>
                Select who is permitted to see each part of your profile and
                presence.
              </p>
            </div>

            <div className="privacy-rows">
              {VISIBILITY_FIELDS.map(({ key, title, description, Icon }) => (
                <div className="privacy-control-row" key={key}>
                  <div className="privacy-control-info">
                    <span className="privacy-control-icon" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <div>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </div>
                  </div>

                  <div
                    className="privacy-segmented"
                    role="radiogroup"
                    aria-label={title}
                  >
                    {VISIBILITY_OPTIONS.map((opt) => {
                      const active = form[key] === opt.value;
                      const OptIcon = opt.Icon;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`privacy-seg-btn ${active ? "is-selected" : ""}`}
                          onClick={() => setField(key, opt.value)}
                        >
                          <OptIcon size={13} />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="workspace-card privacy-card">
            <div className="privacy-card-head">
              <h2>
                <Search size={17} /> Discovery &amp; connection requests
              </h2>
              <p>
                Manage how people can find you and initiate new connections.
              </p>
            </div>

            <div className="privacy-rows">
              {DISCOVERY_TOGGLES.map(({ key, title, description, Icon }) => {
                const checked = Boolean(form[key]);
                return (
                  <label className="privacy-toggle-row" key={key}>
                    <div className="privacy-control-info">
                      <span className="privacy-control-icon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <div>
                        <strong>{title}</strong>
                        <small>{description}</small>
                      </div>
                    </div>

                      <span className="privacy-switch">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => setField(key, e.target.checked)}
                        />
                      <span className="privacy-switch-track" aria-hidden="true" />
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          <div className="privacy-footer-actions">
            {isDirty && (
              <button
                type="button"
                className="secondary-action"
                onClick={handleReset}
                disabled={saving}
              >
                <RotateCcw size={15} /> Discard changes
              </button>
            )}
            <button
              type="submit"
              className="primary-action"
              disabled={saving || !isDirty}
            >
              <Save size={15} />
              {saving ? "Saving privacy settings…" : "Save privacy settings"}
            </button>
          </div>
        </form>
      )}
    </WorkspacePage>
  );
}
