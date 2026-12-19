import { useCallback, useEffect, useState } from 'react'
import { sb } from './lib'

const initials = (name = 'Student') => name.trim().split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase()
const timeAgo = (value) => {
  const mins = Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 60000))
  if (mins < 60) return mins + 'm ago'
  if (mins < 1440) return Math.floor(mins / 60) + 'h ago'
  return Math.floor(mins / 1440) + 'd ago'
}


async function optimizeStudentCard(file) {
  if (!file.type.startsWith('image/')) return file
  try {
    const bitmap = await createImageBitmap(file)
    const maxSide = 1800
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= 2 * 1024 * 1024 && file.type === 'image/jpeg') {
      bitmap.close?.()
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    if (!blob) return file
    return new File([blob], file.name.replace(/\\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: Date.now() })
  } catch {
    return file
  }
}

export default function SocialHome({ onLegacyChat }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [posts, setPosts] = useState([])
  const [reels, setReels] = useState([])
  const [likedPosts, setLikedPosts] = useState([])
  const [unreadMessages, setUnreadMessages] = useState(0)
  const [feedMode, setFeedMode] = useState('latest')
  const [mode, setMode] = useState('login')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [draft, setDraft] = useState('')
  const [activeTab, setActiveTab] = useState('home')
  const [idCardFile, setIdCardFile] = useState(null)
  const [cardSubmitted, setCardSubmitted] = useState(false)
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [exploreUsers, setExploreUsers] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [following, setFollowing] = useState([])
  const [comments, setComments] = useState({})
  const [commentPost, setCommentPost] = useState(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [selectedChat, setSelectedChat] = useState(null)
  const [messages, setMessages] = useState([])
  const [messageDraft, setMessageDraft] = useState('')
  const [conversations, setConversations] = useState([])
  const [myPosts, setMyPosts] = useState([])
  const [profileEdit, setProfileEdit] = useState(false)
  const [editName, setEditName] = useState('')
  const [editUsername, setEditUsername] = useState('')
  const [editBio, setEditBio] = useState('')
  const [editAvatar, setEditAvatar] = useState('')
  const [editCover, setEditCover] = useState('')
  const [profileUploading, setProfileUploading] = useState('')
  const [postFile, setPostFile] = useState(null)

  const loadProfile = useCallback(async (user) => {
    if (!user) { setProfile(null); return }
    const fields = 'user_id,display_name,username,bio,avatar_url,college_id,batch,verification_status,created_at,updated_at,cover_url'
    const { data: existing, error: profileError } = await sb.from('social_profiles').select(fields).eq('user_id', user.id).maybeSingle()
    if (profileError) throw profileError
    if (existing) {
      setProfile(existing)
      const { data: cardStatus, error: cardStatusError } = await sb.rpc('get_my_social_card_status')
      if (cardStatusError) throw cardStatusError
      setCardSubmitted(Boolean(cardStatus))
      return
    }

    // Email-confirmation signups have no session at registration time.
    // Create the pending profile on the first successful sign-in if it is missing.
    const metadata = user.user_metadata || {}
    const fullName = String(metadata.full_name || user.email?.split('@')[0] || 'NSC Student').trim().slice(0, 80)
    const rawUsername = String(metadata.username || '').trim().toLowerCase()
    const validUsername = /^[a-z0-9_]{3,24}$/.test(rawUsername)
    const fallbackBase = String(user.email?.split('@')[0] || 'student').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 14)
    const fallbackUsername = (fallbackBase.length >= 3 ? fallbackBase : 'student') + '_' + user.id.replace(/-/g, '').slice(0, 6)
    const { error: insertError } = await sb.from('social_profiles').insert({
      user_id: user.id,
      full_name: fullName.length >= 2 ? fullName : 'NSC Student',
      username: validUsername ? rawUsername : fallbackUsername
    })
    if (insertError && insertError.code !== '23505') throw insertError

    const { data: created, error: reloadError } = await sb.from('social_profiles').select(fields).eq('user_id', user.id).maybeSingle()
    if (reloadError) throw reloadError
    if (!created && validUsername) {
      const { error: fallbackError } = await sb.from('social_profiles').insert({
        user_id: user.id,
        full_name: fullName.length >= 2 ? fullName : 'NSC Student',
        username: fallbackUsername
      })
      if (fallbackError && fallbackError.code !== '23505') throw fallbackError
      const { data: fallbackProfile, error: fallbackReadError } = await sb.from('social_profiles').select(fields).eq('user_id', user.id).maybeSingle()
      if (fallbackReadError) throw fallbackReadError
      if (!fallbackProfile) throw new Error('Your account is signed in, but the student profile could not be created. Please contact NSC support.')
      setProfile(fallbackProfile)
      return
    }
    if (!created) throw new Error('Your account is signed in, but the student profile could not be created. Please contact NSC support.')
    setProfile(created)
    setCardSubmitted(false)
  }, [])

  const loadFeed = useCallback(async () => {
    let request = sb.from('social_posts')
      .select('id,body,media_url,media_type,created_at,author_id,social_profiles!social_posts_author_id_fkey(display_name,username,avatar_url,verification_status),social_reactions(count),social_comments(count)')
    if (feedMode === 'following') {
      const { data: authData, error: authError } = await sb.auth.getUser()
      if (authError) throw authError
      if (!authData.user) { setPosts([]); return }
      const { data: follows, error: followsError } = await sb.from('social_follows').select('following_id').eq('follower_id', authData.user.id)
      if (followsError) throw followsError
      const ids = (follows || []).map(item => item.following_id)
      if (!ids.length) { setPosts([]); return }
      request = request.in('author_id', ids)
    }
    const { data, error: feedError } = await request.order('created_at', { ascending: false }).limit(30)
    if (feedError) throw feedError
    const rows = data || []
    setPosts(rows)
    const { data: authData, error: authError } = await sb.auth.getUser()
    if (authError) throw authError
    if (authData.user) {
      const { data: reactions, error: reactionError } = await sb.from('social_reactions')
        .select('post_id').eq('user_id', authData.user.id)
      if (reactionError) throw reactionError
      setLikedPosts((reactions || []).map(item => item.post_id))
    } else setLikedPosts([])
  }, [feedMode])

  useEffect(() => {
    let alive = true
    sb.auth.getSession().then(async ({ data }) => {
      if (!alive) return
      setSession(data.session)
      if (data.session) {
        try { await loadProfile(data.session.user); if (alive) await loadFeed() }
        catch (e) { if (alive) setError(e.message) }
      }
      if (alive) setLoading(false)
    })
    const { data: listener } = sb.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') { setRecoveryMode(true); setError('') }
      setSession(next)
      if (!next) { setProfile(null); setPosts([]) }
      else setTimeout(() => loadProfile(next.user).then(loadFeed).catch(e => setError(e.message)), 0)
    })
    return () => { alive = false; listener.subscription.unsubscribe() }
  }, [loadFeed, loadProfile])

  async function authenticate(e) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (mode === 'signup') {
        const { data, error: authError } = await sb.auth.signUp({ email, password, options: { data: { full_name: fullName.trim(), username: username.trim().toLowerCase() } } })
        if (authError) throw authError
        if (data.session) {
          const { error: insertError } = await sb.from('social_profiles').insert({ user_id: data.user.id, full_name: fullName.trim(), username: username.trim().toLowerCase() })
          if (insertError) throw insertError
          await loadProfile(data.user)
        } else {
          setError('Account created. Email confirmation may be required; sign in after confirming your email.')
          setMode('login')
        }
      } else {
        const { error: authError } = await sb.auth.signInWithPassword({ email, password })
        if (authError) throw authError
      }
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function requestPasswordReset(e) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const { error: resetError } = await sb.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}${window.location.pathname}`
      })
      if (resetError) throw resetError
      setError('Password reset link পাঠানো হয়েছে। Gmail inbox ও Spam folder দেখুন।')
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function saveNewPassword(e) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (newPassword.length < 8) throw new Error('Password কমপক্ষে ৮ অক্ষরের হতে হবে।')
      const { error: updateError } = await sb.auth.updateUser({ password: newPassword })
      if (updateError) throw updateError
      setRecoveryMode(false); setNewPassword(''); setPassword('')
      setError('নতুন Password সফলভাবে সেট হয়েছে। এখন থেকে নতুন Password দিয়ে Login করুন।')
      await sb.auth.signOut()
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function createProfile(e) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const { error: insertError } = await sb.from('social_profiles').insert({
        user_id: session.user.id, full_name: fullName.trim(), username: username.trim().toLowerCase()
      })
      if (insertError) throw insertError
      await loadProfile(session.user)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function submitStudentCard(e) {
    e.preventDefault()
    if (!idCardFile || !profile) return
    setBusy(true); setError('')
    try {
      if (!['image/jpeg','image/png','image/webp','application/pdf'].includes(idCardFile.type)) throw new Error('Upload a JPG, PNG, WEBP or PDF file.')
      if (idCardFile.size > 10 * 1024 * 1024) throw new Error('Student ID card must be 10 MB or smaller.')

      // Resize large photos before upload to reduce mobile network time.
      // OCR is deliberately not run in the student's browser: admin review is authoritative.
      const uploadFile = await optimizeStudentCard(idCardFile)
      const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const path = `${session.user.id}/${Date.now()}-${safeName}`
      const { error: uploadError } = await sb.storage.from('social-id-cards').upload(path, uploadFile, { upsert: false })
      if (uploadError) throw uploadError

      const { data: saved, error: updateError } = await sb.rpc('submit_my_social_student_card', { p_path: path })
      if (updateError) throw updateError
      if (!saved) throw new Error('Your profile could not be found. Please sign in again.')

      const now = new Date().toISOString()
      const { error: ocrSaveError } = await sb.from('social_id_ocr_reviews').upsert({
        user_id: session.user.id,
        extracted_text: null,
        confidence: null,
        ocr_status: 'needs_manual_review',
        completed_at: null,
        updated_at: now
      })
      if (ocrSaveError) throw ocrSaveError

      setIdCardFile(null)
      setCardSubmitted(true)
      await loadProfile(session.user)
      setError('Student ID card জমা হয়েছে। Admin এখন কার্ডটি দেখে যাচাই করবেন।')
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function optimizeUploadImage(file) {
    if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
    try {
      const bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close?.()
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84))
      return blob ? new File([blob], file.name.replace(/\\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: Date.now() }) : file
    } catch { return file }
  }

  async function uploadSocialMedia(file, folder) {
    const allowed = ['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime']
    if (!allowed.includes(file.type)) throw new Error('JPG, PNG, WEBP, GIF, MP4, WEBM বা MOV ফাইল দিন।')
    if (file.size > 100 * 1024 * 1024) throw new Error('ফাইল সর্বোচ্চ 100 MB হতে পারবে।')
    const uploadFile = file.type.startsWith('image/') ? await optimizeUploadImage(file) : file
    const ext = uploadFile.type === 'image/jpeg' ? 'jpg' : (uploadFile.name.split('.').pop() || 'bin').toLowerCase()
    const path = session.user.id + '/' + folder + '/' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + ext
    const { error: uploadError } = await sb.storage.from('social-media').upload(path, uploadFile, { upsert: false, contentType: uploadFile.type, cacheControl: '3600' })
    if (uploadError) throw uploadError
    return sb.storage.from('social-media').getPublicUrl(path).data.publicUrl
  }

  async function uploadProfileImage(file, field) {
    if (!file) return
    setProfileUploading(field); setError('')
    try {
      if (!file.type.startsWith('image/')) throw new Error('Profile ও cover photo হিসেবে image file দিন।')
      const url = await uploadSocialMedia(file, 'profiles')
      const { data, error: e } = await sb.from('social_profiles').update({ [field]: url, updated_at: new Date().toISOString() }).eq('user_id', session.user.id).select('user_id,display_name,username,bio,avatar_url,college_id,batch,verification_status,created_at,updated_at,cover_url').single()
      if (e) throw e
      setProfile(data)
      if (field === 'avatar_url') setEditAvatar(url)
      if (field === 'cover_url') setEditCover(url)
    } catch (e) { setError(e.message) }
    finally { setProfileUploading('') }
  }

  async function publish(e) {
    e.preventDefault()
    if ((!draft.trim() && !postFile) || !profile) return
    setBusy(true); setError('')
    try {
      let mediaUrl = null, mediaType = null
      if (postFile) {
        mediaUrl = await uploadSocialMedia(postFile, 'posts')
        mediaType = postFile.type.startsWith('video/') ? 'video' : 'image'
      }
      const { error: postError } = await sb.from('social_posts').insert({ author_id: session.user.id, body: draft.trim(), media_url: mediaUrl, media_type: mediaType })
      if (postError) throw postError
      const wasVideo = Boolean(postFile?.type.startsWith('video/'))
      setDraft(''); setPostFile(null)
      await loadFeed()
      if (wasVideo) setActiveTab('reels')
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function loadReels() {
    const { data, error: reelsError } = await sb.from('social_posts')
      .select('id,body,media_url,media_type,created_at,author_id,social_profiles!social_posts_author_id_fkey(display_name,username,avatar_url,verification_status),social_reactions(count),social_comments(count)')
      .eq('media_type', 'video').order('created_at', { ascending: false }).limit(50)
    if (reelsError) setError(reelsError.message)
    else setReels(data || [])
  }

  async function deletePost(postId) {
    if (!window.confirm('Delete this post permanently?')) return
    const { error: deleteError } = await sb.from('social_posts').delete().eq('id', postId).eq('author_id', session.user.id)
    if (deleteError) { setError(deleteError.message); return }
    setPosts(old => old.filter(post => post.id !== postId))
    setReels(old => old.filter(post => post.id !== postId))
    setMyPosts(old => old.filter(post => post.id !== postId))
  }

  async function toggleLike(postId) {
    const existing = await sb.from('social_reactions').select('post_id').eq('post_id', postId).eq('user_id', session.user.id).maybeSingle()
    if (existing.error) { setError(existing.error.message); return }
    const result = existing.data
      ? await sb.from('social_reactions').delete().eq('post_id', postId).eq('user_id', session.user.id)
      : await sb.from('social_reactions').insert({ post_id: postId, user_id: session.user.id, reaction: 'like' })
    if (result.error) setError(result.error.message)
    else {
      setLikedPosts(old => existing.data ? old.filter(id => id !== postId) : [...old, postId])
      await loadFeed()
      if (activeTab === 'reels') await loadReels()
    }
  }

  async function loadExploreUsers(query = searchQuery) {
    let request = sb.from('social_profiles').select('user_id,display_name,username,bio,avatar_url,verification_status')
      .eq('verification_status', 'verified').neq('user_id', session.user.id).order('display_name').limit(60)
    if (query.trim()) request = request.or('display_name.ilike.%' + query.trim() + '%,username.ilike.%' + query.trim() + '%')
    const { data, error: e } = await request
    if (e) setError(e.message)
    else setExploreUsers(data || [])
    const { data: follows, error: followError } = await sb.from('social_follows').select('following_id').eq('follower_id', session.user.id)
    if (followError) setError(followError.message)
    else setFollowing((follows || []).map(x => x.following_id))
  }

  async function toggleFollow(userId) {
    const isFollowing = following.includes(userId)
    const result = isFollowing
      ? await sb.from('social_follows').delete().eq('follower_id', session.user.id).eq('following_id', userId)
      : await sb.from('social_follows').insert({ follower_id: session.user.id, following_id: userId })
    if (result.error) setError(result.error.message)
    else setFollowing(old => isFollowing ? old.filter(id => id !== userId) : [...old, userId])
  }

  async function loadComments(postId) {
    const { data, error: e } = await sb.from('social_comments')
      .select('id,body,created_at,author_id,social_profiles!social_comments_author_id_fkey(display_name,username)')
      .eq('post_id', postId).order('created_at', { ascending: true })
    if (e) setError(e.message)
    else setComments(old => ({ ...old, [postId]: data || [] }))
  }

  async function submitComment(e) {
    e.preventDefault()
    if (!commentPost || !commentDraft.trim()) return
    const { error: e2 } = await sb.from('social_comments').insert({ post_id: commentPost, author_id: session.user.id, body: commentDraft.trim() })
    if (e2) setError(e2.message)
    else { setCommentDraft(''); await loadComments(commentPost); await loadFeed() }
  }

  async function loadConversations() {
    const { data, error: e } = await sb.from('social_messages')
      .select('id,sender_id,recipient_id,body,created_at,read_at')
      .or('sender_id.eq.' + session.user.id + ',recipient_id.eq.' + session.user.id)
      .order('created_at', { ascending: false }).limit(100)
    if (e) { setError(e.message); return }
    setUnreadMessages((data || []).filter(message => message.recipient_id === session.user.id && !message.read_at).length)
    const latest = new Map()
    for (const m of data || []) {
      const otherId = m.sender_id === session.user.id ? m.recipient_id : m.sender_id
      if (!latest.has(otherId)) latest.set(otherId, m)
    }
    const ids = [...latest.keys()]
    if (!ids.length) { setConversations([]); return }
    const { data: people, error: peopleError } = await sb.from('social_profiles')
      .select('user_id,display_name,username,avatar_url').in('user_id', ids)
    if (peopleError) { setError(peopleError.message); return }
    const byId = new Map((people || []).map(p => [p.user_id, p]))
    setConversations(ids.map(id => ({ person: byId.get(id), last: latest.get(id) })).filter(x => x.person))
  }

  async function openConversation(person) {
    setSelectedChat(person)
    setActiveTab('messages')
    const filter = 'and(sender_id.eq.' + session.user.id + ',recipient_id.eq.' + person.user_id + '),and(sender_id.eq.' + person.user_id + ',recipient_id.eq.' + session.user.id + ')'
    const { data, error: e } = await sb.from('social_messages')
      .select('id,sender_id,recipient_id,body,created_at,read_at')
      .or(filter).order('created_at', { ascending: true }).limit(200)
    if (e) setError(e.message)
    else setMessages(data || [])
    const { error: readError } = await sb.rpc('mark_social_messages_read', { other_user: person.user_id })
    if (readError) setError(readError.message)
    await loadConversations()
  }

  async function sendMessage(e) {
    e.preventDefault()
    if (!selectedChat || !messageDraft.trim()) return
    const body = messageDraft.trim()
    setMessageDraft('')
    const { data, error: e2 } = await sb.from('social_messages')
      .insert({ sender_id: session.user.id, recipient_id: selectedChat.user_id, body })
      .select('id,sender_id,recipient_id,body,created_at,read_at').single()
    if (e2) { setMessageDraft(body); setError(e2.message); return }
    setMessages(old => [...old, data])
    await loadConversations()
  }

  async function saveProfile(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { data, error: e2 } = await sb.from('social_profiles').update({
      display_name: editName.trim(), username: editUsername.trim().toLowerCase(),
      bio: editBio.trim(), avatar_url: editAvatar.trim() || null, cover_url: editCover.trim() || null, updated_at: new Date().toISOString()
    }).eq('user_id', session.user.id).select('user_id,display_name,username,bio,avatar_url,college_id,batch,verification_status,created_at,updated_at,cover_url').single()
    if (e2) setError(e2.message)
    else { setProfile(data); setProfileEdit(false) }
    setBusy(false)
  }

  async function loadMyPosts() {
    const { data, error: e } = await sb.from('social_posts')
      .select('id,body,media_url,media_type,created_at,social_reactions(count),social_comments(count)')
      .eq('author_id', session.user.id).order('created_at', { ascending: false }).limit(50)
    if (e) setError(e.message)
    else setMyPosts(data || [])
  }

  useEffect(() => {
    if (!session || !profile || profile.verification_status !== 'verified') return
    if (activeTab === 'explore') loadExploreUsers()
    if (activeTab === 'messages') loadConversations()
    if (activeTab === 'profile') loadMyPosts()
    if (activeTab === 'reels') loadReels()
  }, [activeTab, session, profile])

  useEffect(() => {
    if (!session) return
    const channel = sb.channel('social-dm-' + session.user.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'social_messages' }, payload => {
        const m = payload.new
        const isOpenConversation = Boolean(selectedChat) && (
          (m.sender_id === session.user.id && m.recipient_id === selectedChat.user_id) ||
          (m.sender_id === selectedChat.user_id && m.recipient_id === session.user.id)
        )
        if (isOpenConversation) {
          setMessages(old => old.some(x => x.id === m.id) ? old : [...old, m])
          if (m.recipient_id === session.user.id) {
            void sb.rpc('mark_social_messages_read', { other_user: selectedChat.user_id })
              .then(({ error: readError }) => { if (readError) setError(readError.message) })
          }
        }
        void loadConversations()
      }).subscribe()
    return () => { sb.removeChannel(channel) }
  }, [session, selectedChat])

  if (loading) return <div className="min-h-screen grid place-items-center bg-slate-50 text-slate-500">Loading NSC Social…</div>

  if (recoveryMode) return (
    <main className="min-h-screen bg-[#f5f7fb] px-4 py-8 flex items-center justify-center">
      <form onSubmit={saveNewPassword} className="w-full max-w-md rounded-3xl bg-white p-8 shadow-xl">
        <div className="text-xs font-bold tracking-[.2em] text-blue-700">NSC SOCIAL</div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Set a new password</h1>
        <p className="mt-2 text-sm text-slate-500">Gmail-এর Reset link দিয়ে ফিরে এসেছেন। নতুন Password দিন।</p>
        <input required minLength="8" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password (at least 8 characters)" className="mt-6 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500" />
        {error && <p className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <button disabled={busy} className="mt-4 w-full rounded-xl bg-[#173d76] px-4 py-3 font-semibold text-white disabled:opacity-60">{busy ? 'Saving…' : 'Update password'}</button>
      </form>
    </main>
  )

  if (!session) return (
    <main className="min-h-screen bg-[#f5f7fb] px-4 py-8 flex items-center justify-center">
      <div className="w-full max-w-5xl overflow-hidden rounded-[2rem] bg-white shadow-2xl grid md:grid-cols-2">
        <section className="bg-gradient-to-br from-[#10264d] via-[#174477] to-[#3679bd] p-8 md:p-12 text-white flex flex-col justify-between min-h-[360px]">
          <div><div className="text-sm font-bold tracking-[.24em] text-blue-100">NSC SOCIAL</div><h1 className="mt-12 text-4xl md:text-5xl font-semibold leading-tight">Your campus.<br/>Your people.</h1><p className="mt-5 text-blue-100 leading-7">A verified student network to share ideas, discover communities and stay connected.</p></div>
          <div className="mt-12 text-sm text-blue-100/80">Narsingdi Science College · Growing across Bangladesh</div>
        </section>
        <section className="p-7 md:p-12">
          <h2 className="text-2xl font-bold text-slate-900">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
          <p className="mt-2 text-sm text-slate-500">Use your account to join the student community.</p>
          {mode === 'recover' ? (
            <form onSubmit={requestPasswordReset} className="mt-7 space-y-4">
              <input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Gmail address" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500" />
              {error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
              <button disabled={busy} className="w-full rounded-xl bg-[#173d76] px-4 py-3 font-semibold text-white disabled:opacity-60">{busy ? 'Sending…' : 'Send reset link'}</button>
              <button type="button" onClick={() => { setMode('login'); setError('') }} className="w-full text-sm font-semibold text-blue-700">Back to login</button>
            </form>
          ) : <form onSubmit={authenticate} className="mt-7 space-y-4">
            {mode === 'signup' && <>
              <input required minLength="2" maxLength="80" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Full name" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/>
              <input required minLength="3" maxLength="24" pattern="[A-Za-z0-9_]+" value={username} onChange={e => setUsername(e.target.value)} placeholder="Username (letters, numbers, _)" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/>
            </>}
            <input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email address" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/>
            <input required minLength="8" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password (at least 8 characters)" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/>
            {error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
            <button disabled={busy} className="w-full rounded-xl bg-[#173d76] px-4 py-3 font-semibold text-white hover:bg-[#102b55] disabled:opacity-60">{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          </form>}
          {mode === 'login' && <button type="button" onClick={() => { setMode('recover'); setError('') }} className="mt-4 block text-sm font-semibold text-blue-700">Forgot password?</button>}
          {mode !== 'recover' && <button onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError('') }} className="mt-5 text-sm font-semibold text-blue-700">{mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}</button>}
          <p className="mt-8 text-xs leading-5 text-slate-400">Student verification is required before posting or interacting. Your student ID card is never shown publicly.</p>
        </section>
      </div>
    </main>
  )

  if (!profile) return (
    <main className="min-h-screen bg-slate-50 p-4 grid place-items-center"><form onSubmit={createProfile} className="w-full max-w-md rounded-3xl bg-white p-7 shadow-xl">
      <div className="text-xs font-bold tracking-[.2em] text-blue-700">NSC SOCIAL</div><h1 className="mt-3 text-2xl font-bold">Set up your profile</h1><p className="mt-2 text-sm text-slate-500">Your public name and username will appear on posts.</p>
      <div className="mt-6 space-y-3"><input required minLength="2" maxLength="80" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Full name" className="w-full rounded-xl border border-slate-200 bg-white p-3 text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/><input required minLength="3" maxLength="24" pattern="[A-Za-z0-9_]+" value={username} onChange={e => setUsername(e.target.value)} placeholder="Username" className="w-full rounded-xl border p-3"/></div>
      {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}<button disabled={busy} className="mt-5 w-full rounded-xl bg-blue-700 p-3 font-semibold text-white">{busy ? 'Saving…' : 'Create profile'}</button>
      <button type="button" onClick={() => sb.auth.signOut()} className="mt-3 w-full text-sm text-slate-500">Sign out</button>
    </form></main>
  )

  if (profile.verification_status !== 'verified') return (
    <main className="min-h-screen bg-[#f5f7fb] p-4 grid place-items-center"><div className="w-full max-w-lg rounded-3xl bg-white p-8 text-center shadow-xl">
      <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-amber-50 text-3xl">⌛</div><h1 className="mt-5 text-2xl font-bold text-slate-900">Profile awaiting verification</h1><p className="mt-3 text-slate-600">Your account is created, but a college admin must verify your student status before you can post, like or comment.</p><p className="mt-3 text-sm text-slate-400">Signed in as {(profile.display_name || profile.username)} · @{profile.username}</p><form onSubmit={submitStudentCard} className="mt-6 rounded-2xl border border-slate-200 p-4 text-left"><label className="block text-sm font-semibold text-slate-800">Student ID card verification</label><p className="mt-1 text-xs leading-5 text-slate-500">Upload a clear student ID card photo or PDF. It stays private. Large photos are resized automatically; your card goes directly to admin review.</p><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>setIdCardFile(e.target.files?.[0] || null)} className="mt-3 block w-full text-sm"/><button disabled={busy || !idCardFile} className="mt-3 w-full rounded-xl bg-blue-700 p-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Uploading card…' : cardSubmitted ? 'Replace student ID card' : 'Submit student ID card'}</button>{cardSubmitted && <p className="mt-2 text-xs text-emerald-700">✓ ID card submitted. Your ID is queued for private admin review.</p>}</form>{error && <p className="mt-3 text-sm text-rose-600">{error}</p>}<button onClick={() => sb.auth.signOut()} className="mt-4 rounded-xl border px-5 py-3 text-sm font-semibold">Sign out</button></div></main>
  )

  return (
    <div className="min-h-screen bg-[#f5f7fb] pb-24 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
          <div className="text-xl font-black tracking-tight text-[#173d76]">NSC<span className="text-slate-900"> Social</span></div>
          <div className="hidden flex-1 md:block"><input value={searchQuery} onChange={e=>{const value=e.target.value;setSearchQuery(value);setActiveTab('explore');loadExploreUsers(value)}} placeholder="Search students by name or username" aria-label="Search students" className="w-full max-w-xl rounded-full bg-slate-100 px-5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-200"/></div>
          <div className="ml-auto flex items-center gap-2"><button onClick={()=>{setActiveTab('messages');loadConversations()}} title="Open messages" aria-label={`Open messages${unreadMessages?`, ${unreadMessages} unread`:''}`} className="relative rounded-full bg-slate-100 px-3 py-2 text-sm">✉{unreadMessages>0&&<span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unreadMessages>99?'99+':unreadMessages}</span>}</button><button onClick={()=>setActiveTab('profile')} title="Open profile" aria-label="Open profile" className="grid h-9 w-9 place-items-center overflow-hidden rounded-full bg-blue-100 text-sm font-bold text-blue-800">{profile.avatar_url?<img src={profile.avatar_url} alt="" className="h-full w-full object-cover"/>:initials((profile.display_name || profile.username))}</button><button onClick={onLegacyChat} className="text-xs font-semibold text-blue-700">Legacy chat</button><button onClick={() => sb.auth.signOut()} className="text-xs font-semibold text-slate-500">Sign out</button></div>
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[220px_minmax(0,640px)_280px]">
        <aside className="hidden lg:block"><div className="sticky top-24 rounded-2xl bg-white p-3 shadow-sm">{[['home','🏠','Home'],['reels','🎬','Reels'],['explore','🔎','Explore'],['communities','👥','Communities'],['messages','💬','Messages'],['profile','👤','My profile']].map(([id,icon,label]) => <button key={id} onClick={() => setActiveTab(id)} className={`mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold ${activeTab===id?'bg-blue-50 text-blue-800':'text-slate-600 hover:bg-slate-50'}`}>{icon} {label}</button>)}<div className="mt-4 border-t pt-4"><button onClick={onLegacyChat} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600">Open legacy chat</button></div></div></aside>
        <main className="min-w-0">
          {error && <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700"><span className="min-w-0 break-words">{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss message" className="shrink-0 font-bold">×</button></div>}
          {activeTab === "home" && <>
          <div className="mb-5 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-blue-700">Campus community</p><h1 className="mt-1 text-2xl font-bold">Your feed</h1></div><span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">✓ Verified student</span></div>
          <form onSubmit={publish} className="mb-5 rounded-2xl bg-white p-4 shadow-sm"><div className="flex gap-3"><div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-blue-100 font-bold text-blue-800">{profile.avatar_url?<img src={profile.avatar_url} alt="" className="h-full w-full object-cover"/>:initials((profile.display_name || profile.username))}</div><textarea value={draft} onChange={e=>setDraft(e.target.value)} maxLength={5000} rows={3} placeholder="What's happening? Share a thought, photo or Reel…" className="min-w-0 flex-1 resize-y rounded-xl bg-slate-50 p-3 text-sm outline-none focus:ring-2 focus:ring-blue-100"/></div>{postFile && <div className="mt-3 flex items-center justify-between rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-800"><span className="truncate">{postFile.name} · {(postFile.size/1024/1024).toFixed(1)} MB</span><button type="button" onClick={()=>setPostFile(null)} className="ml-3 font-bold">Remove</button></div>}<div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3"><label className="cursor-pointer rounded-xl bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-blue-50">▧ Photo / Video / Reel<input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" className="hidden" onChange={e=>setPostFile(e.target.files?.[0]||null)}/></label><button disabled={busy||(!draft.trim()&&!postFile)} className="rounded-xl bg-[#173d76] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy?'Uploading…':'Publish post'}</button></div><p className="mt-2 text-[11px] text-slate-400">Images are optimized automatically · Videos up to 100 MB</p></form>
          <div className="mb-4 flex gap-2"><button onClick={()=>setFeedMode('latest')} className={`rounded-full px-4 py-2 text-sm font-semibold shadow-sm ${feedMode==='latest'?'bg-[#173d76] text-white':'bg-white text-slate-500'}`}>Latest</button><button onClick={()=>setFeedMode('following')} className={`rounded-full px-4 py-2 text-sm font-semibold shadow-sm ${feedMode==='following'?'bg-[#173d76] text-white':'bg-white text-slate-500'}`}>Following</button><button onClick={loadFeed} aria-label="Refresh feed" className="ml-auto rounded-full bg-white px-3 py-2 text-sm text-slate-600 shadow-sm">↻</button></div>
          {posts.length===0 && <div className="rounded-2xl bg-white p-10 text-center shadow-sm"><div className="text-4xl">🌱</div><h2 className="mt-3 font-bold">Your community starts here</h2><p className="mt-2 text-sm text-slate-500">Be the first to share something with verified students.</p></div>}
          <div className="space-y-4">{posts.map(post => <article id={`post-${post.id}`} key={post.id} className="rounded-2xl bg-white p-5 shadow-sm"><div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-full bg-gradient-to-br from-blue-100 to-indigo-100 font-bold text-blue-800">{initials(post.social_profiles?.display_name)}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{post.social_profiles?.display_name || 'Student'} <span className="font-normal text-slate-400">@{post.social_profiles?.username}</span></p><p className="text-xs text-slate-400">{timeAgo(post.created_at)} · NSC</p></div>{post.author_id===session.user.id&&<button onClick={()=>deletePost(post.id)} aria-label="Delete post" title="Delete post" className="rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">Delete</button>}</div><p className="mt-4 whitespace-pre-wrap text-[15px] leading-7">{post.body}</p>{post.media_url && (post.media_type === "video" ? <video src={post.media_url} controls playsInline preload="metadata" className="mt-3 max-h-[560px] w-full rounded-xl bg-black"/> : <img src={post.media_url} alt="Post attachment" loading="lazy" className="mt-3 max-h-[560px] w-full rounded-xl object-cover"/>)}<div className="mt-4 flex items-center gap-5 border-t pt-3 text-sm text-slate-500"><button onClick={()=>toggleLike(post.id)} aria-pressed={likedPosts.includes(post.id)} className={`font-semibold ${likedPosts.includes(post.id)?'text-blue-700':'text-slate-500 hover:text-blue-700'}`}>{likedPosts.includes(post.id)?'♥ Liked':'♡ Like'} · {post.social_reactions?.[0]?.count || 0}</button><button onClick={async()=>{setCommentPost(commentPost===post.id?null:post.id);if(commentPost!==post.id&&!comments[post.id])await loadComments(post.id)}} className="font-semibold hover:text-blue-700">▢ Comment · {post.social_comments?.[0]?.count || 0}</button><button onClick={async()=>{try{await navigator.clipboard.writeText(window.location.origin+window.location.pathname+'#post-'+post.id);setError('Post link copied.')}catch{setError('Could not copy the post link on this device.')}}} className="ml-auto">↗ Share</button></div>{commentPost===post.id&&<section className="mt-3 border-t pt-3"><div className="mb-3 space-y-2">{(comments[post.id]||[]).map(comment=><div key={comment.id} className="rounded-xl bg-slate-50 px-3 py-2"><p className="text-xs font-bold text-slate-700">{comment.social_profiles?.display_name||'Student'} <span className="font-normal text-slate-400">@{comment.social_profiles?.username}</span></p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{comment.body}</p></div>)}{!(comments[post.id]||[]).length&&<p className="text-xs text-slate-400">No comments yet. Start the conversation.</p>}</div><form onSubmit={submitComment} className="flex gap-2"><input value={commentDraft} onChange={e=>setCommentDraft(e.target.value)} maxLength={2000} placeholder="Write a comment…" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"/><button disabled={!commentDraft.trim()} className="rounded-xl bg-[#173d76] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Send</button></form></section>}</article>)}</div>
        </>}
          {activeTab === "reels" && <section><div className="mb-4"><h1 className="text-2xl font-bold">Reels</h1><p className="mt-1 text-sm text-slate-500">Short videos shared by verified students.</p></div>{reels.length===0?<div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No Reels yet. Share a video from Home to start.</div>:<div className="grid gap-4 sm:grid-cols-2">{reels.map(reel=><article id={`post-${reel.id}`} key={reel.id} className="overflow-hidden rounded-2xl bg-white shadow-sm"><video src={reel.media_url} controls playsInline preload="metadata" className="aspect-[9/16] max-h-[620px] w-full bg-black object-contain"/><div className="p-4"><p className="text-sm font-semibold">{reel.social_profiles?.display_name || reel.social_profiles?.username || 'Student'} <span className="font-normal text-slate-400">@{reel.social_profiles?.username}</span></p>{reel.body&&<p className="mt-2 whitespace-pre-wrap text-sm">{reel.body}</p>}<div className="mt-3 flex items-center gap-4 border-t pt-3 text-sm"><button onClick={()=>toggleLike(reel.id)} className={likedPosts.includes(reel.id)?'font-semibold text-blue-700':'font-semibold text-slate-500'}>{likedPosts.includes(reel.id)?'♥ Liked':'♡ Like'} · {reel.social_reactions?.[0]?.count||0}</button><button onClick={async()=>{try{await navigator.clipboard.writeText(window.location.origin+window.location.pathname+'#post-'+reel.id);setError('Reel link copied.')}catch{setError('Could not copy the link.')}}} className="ml-auto text-slate-500">↗ Share</button>{reel.author_id===session.user.id&&<button onClick={()=>deletePost(reel.id)} className="text-rose-600">Delete</button>}</div></div></article>)}</div>}</section>}
          {activeTab === "communities" && <section><h1 className="text-2xl font-bold">Campus communities</h1><p className="mb-4 mt-1 text-sm text-slate-500">Join the existing NSC student community spaces.</p><div className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-sm"><div className="grid h-12 w-12 place-items-center rounded-2xl bg-blue-50 text-2xl">🌐</div><div className="min-w-0 flex-1"><h2 className="font-bold">NSC Anonymous Group</h2><p className="mt-1 text-xs text-slate-500">Campus-wide group conversation for verified students.</p></div><button onClick={onLegacyChat} className="rounded-xl bg-[#173d76] px-4 py-2 text-xs font-semibold text-white">Open group</button></div></section>}
          {activeTab === "explore" && <section><h1 className="text-2xl font-bold">Explore students</h1><p className="mb-4 mt-1 text-sm text-slate-500">Find verified students, follow them or start a private chat.</p><input value={searchQuery} onChange={e=>{setSearchQuery(e.target.value);loadExploreUsers(e.target.value)}} placeholder="Search by name or username" className="mb-4 w-full rounded-xl border bg-white px-4 py-3 text-sm"/><div className="grid gap-3 sm:grid-cols-2">{exploreUsers.map(person=><div key={person.user_id} className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm"><div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-blue-100 font-bold text-blue-800">{person.avatar_url?<img src={person.avatar_url} alt="" className="h-full w-full object-cover"/>:initials(person.display_name)}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{person.display_name}</p><p className="text-xs text-slate-400">@{person.username}</p><p className="mt-1 line-clamp-2 text-xs text-slate-500">{person.bio || "NSC Social student"}</p></div><div className="flex flex-col gap-2"><button onClick={()=>toggleFollow(person.user_id)} className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white">{following.includes(person.user_id)?"Following":"Follow"}</button><button onClick={()=>openConversation(person)} className="rounded-lg border px-3 py-2 text-xs font-semibold text-blue-700">Chat</button></div></div>)}</div>{exploreUsers.length===0 && <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-500">No verified students found.</p>}</section>}
          {activeTab === "messages" && <section className="overflow-hidden rounded-2xl bg-white shadow-sm"><div className="border-b p-4"><h1 className="text-xl font-bold">Chats</h1><p className="text-xs text-slate-500">Private messages with verified students</p></div><div className="grid min-h-[60vh] md:grid-cols-[260px_1fr]"><div className={selectedChat?"hidden border-r md:block":"border-r"}>{conversations.map(c=><button key={c.person.user_id} onClick={()=>openConversation(c.person)} className="flex w-full items-center gap-3 border-b p-3 text-left hover:bg-slate-50"><div className="grid h-9 w-9 place-items-center rounded-full bg-blue-100 font-bold">{initials(c.person.display_name)}</div><div className="min-w-0"><p className="text-sm font-semibold">{c.person.display_name}</p><p className="truncate text-xs text-slate-500">{c.last.body}</p></div></button>)}<button onClick={()=>{setActiveTab("explore");loadExploreUsers()}} className="m-3 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700">Find students to chat</button></div><div className={selectedChat?"flex min-h-[60vh] flex-col":"hidden md:flex md:items-center md:justify-center"}>{selectedChat?<><div className="border-b p-3"><button onClick={()=>setSelectedChat(null)} className="mr-2 md:hidden">←</button><b>{selectedChat.display_name}</b><span className="ml-2 text-xs text-slate-400">@{selectedChat.username}</span></div><div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4">{messages.map(m=><div key={m.id} className={"flex "+(m.sender_id===session.user.id?"justify-end":"justify-start")}><div className={"max-w-[80%] rounded-2xl px-4 py-2 text-sm "+(m.sender_id===session.user.id?"bg-blue-700 text-white":"bg-white shadow-sm")}>{m.body}</div></div>)}</div><form onSubmit={sendMessage} className="flex gap-2 border-t p-3"><input value={messageDraft} onChange={e=>setMessageDraft(e.target.value)} maxLength={2000} placeholder="Write a message…" className="min-w-0 flex-1 rounded-xl bg-slate-100 px-3 py-3 text-sm"/><button disabled={!messageDraft.trim()} className="rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white">Send</button></form></>:<p className="text-sm text-slate-500">Choose a conversation to start chatting.</p>}</div></div></section>}
          {activeTab === "profile" && <section><div className="overflow-hidden rounded-2xl bg-white shadow-sm"><div className="relative h-40 bg-gradient-to-r from-[#15345f] via-[#2e659b] to-[#80a9d0] sm:h-52">{profile.cover_url && <img src={profile.cover_url} alt="Cover photo" className="h-full w-full object-cover"/>}<div className="absolute inset-0 bg-gradient-to-t from-black/25 to-transparent"/></div><div className="relative px-5 pb-5"><div className="-mt-12 flex items-end gap-4"><div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-3xl border-4 border-white bg-blue-100 text-2xl font-bold text-blue-800 shadow">{profile.avatar_url?<img src={profile.avatar_url} alt="Profile" className="h-full w-full object-cover"/>:initials((profile.display_name || profile.username))}</div><div className="min-w-0 pb-1"><h1 className="truncate text-xl font-bold">{(profile.display_name || profile.username)}</h1><p className="text-sm text-slate-500">@{profile.username}</p></div></div><p className="mt-3 text-xs font-semibold text-emerald-700">✓ Verified student</p><p className="mt-2 text-sm text-slate-600">{profile.bio || "Add a bio to tell students about yourself."}</p><button onClick={()=>{setEditName((profile.display_name || profile.username));setEditUsername(profile.username);setEditBio(profile.bio||"");setEditAvatar(profile.avatar_url||"");setEditCover(profile.cover_url||"");setProfileEdit(!profileEdit)}} className="mt-4 rounded-xl border px-4 py-2 text-sm font-semibold">{profileEdit?"Close editor":"Edit profile"}</button></div></div>{profileEdit && <form onSubmit={saveProfile} className="mt-4 space-y-4 rounded-2xl bg-white p-5 shadow-sm"><h2 className="font-bold">Personalize your profile</h2><div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm font-semibold">Profile photo<div className="mt-2 h-16 w-16 overflow-hidden rounded-2xl bg-slate-100">{profile.avatar_url?<img src={profile.avatar_url} alt="" className="h-full w-full object-cover"/>:null}</div><span className="mt-2 block text-xs font-medium text-blue-700">{profileUploading==="avatar_url"?"Uploading…":"Choose photo"}</span><input type="file" accept="image/*" disabled={!!profileUploading} onChange={e=>uploadProfileImage(e.target.files?.[0],"avatar_url")} className="mt-2 block w-full text-xs"/></label><label className="block text-sm font-semibold">Cover photo<div className="mt-2 h-16 overflow-hidden rounded-xl bg-gradient-to-r from-blue-100 to-indigo-100">{profile.cover_url?<img src={profile.cover_url} alt="" className="h-full w-full object-cover"/>:null}</div><span className="mt-2 block text-xs font-medium text-blue-700">{profileUploading==="cover_url"?"Uploading…":"Choose cover image"}</span><input type="file" accept="image/*" disabled={!!profileUploading} onChange={e=>uploadProfileImage(e.target.files?.[0],"cover_url")} className="mt-2 block w-full text-xs"/></label></div><label className="block text-sm">Public display name (your real name stays private)<input value={editName} onChange={e=>setEditName(e.target.value)} required minLength={2} maxLength={80} className="mt-1 w-full rounded-xl border p-3"/></label><label className="block text-sm">Username<input value={editUsername} onChange={e=>setEditUsername(e.target.value)} required minLength={3} maxLength={24} pattern="[A-Za-z0-9_]+" className="mt-1 w-full rounded-xl border p-3"/></label><label className="block text-sm">Bio<textarea value={editBio} onChange={e=>setEditBio(e.target.value)} maxLength={240} placeholder="Tell your campus community about yourself…" className="mt-1 w-full rounded-xl border p-3"/></label><button disabled={busy||!!profileUploading} className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white">{busy?"Saving…":"Save profile details"}</button></form>}<div className="mb-3 mt-6 flex items-center justify-between"><h2 className="text-lg font-bold">Your posts</h2><span className="text-xs text-slate-400">{myPosts.length} posts</span></div>{myPosts.map(p=><article key={p.id} className="mb-3 rounded-2xl bg-white p-4 shadow-sm"><p className="whitespace-pre-wrap text-sm">{p.body}</p>{p.media_url && (p.media_type==="video"?<video src={p.media_url} controls playsInline preload="metadata" className="mt-3 max-h-[420px] w-full rounded-xl bg-black"/>:<img src={p.media_url} alt="Post attachment" loading="lazy" className="mt-3 max-h-[420px] w-full rounded-xl object-cover"/>)}<p className="mt-2 text-xs text-slate-400">{timeAgo(p.created_at)}</p></article>)}</section>}
        </main>
        <aside className="hidden lg:block"><div className="sticky top-24 space-y-4"><section className="rounded-2xl bg-white p-5 shadow-sm"><h3 className="font-bold">About NSC Social</h3><p className="mt-2 text-sm leading-6 text-slate-500">A trusted space for verified students to connect, learn and share campus life.</p><div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-700">#NSC</span><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-700">#CampusLife</span></div></section><section className="rounded-2xl bg-white p-5 shadow-sm"><h3 className="font-bold">Community guidelines</h3><ul className="mt-3 space-y-2 text-sm text-slate-500"><li>• Respect every student</li><li>• Share authentic information</li><li>• No harassment or bullying</li><li>• Report harmful content</li></ul></section></div></aside>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t bg-white/95 px-2 py-3 backdrop-blur lg:hidden">{[['home','⌂','Home'],['reels','▶','Reels'],['explore','⌕','Explore'],['messages','✉','Chat'],['profile','◎','Profile']].map(([id,icon,label])=><button key={id} onClick={()=>{setActiveTab(id);if(id==='explore')loadExploreUsers();if(id==='messages')loadConversations();if(id==='profile')loadMyPosts()}} className={`flex flex-col items-center gap-1 text-xs ${activeTab===id?'font-bold text-blue-700':'text-slate-500'}`}><span className="text-xl">{icon}</span>{label}</button>)}</nav>
    </div>
  )
}