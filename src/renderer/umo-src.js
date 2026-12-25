import { createApp, h, ref, onMounted } from 'vue'
import { UmoEditor } from '@umoteam/editor'
import '@umoteam/editor/style'

// 兜底占位：Umo 的 Ls() 在元素 id 存在时直接 resolve，避免离线加载外部 Plyr CDN
if (!document.getElementById('plyr-style')) {
  const style = document.createElement('style');
  style.id = 'plyr-style';
  document.head.appendChild(style);
}
if (!document.getElementById('plyr-script')) {
  const script = document.createElement('script');
  script.id = 'plyr-script';
  document.head.appendChild(script);
}

const editorRef = ref(null)
let manualSave = false
let forceSave = false
let lastSyncedHtml = '<p></p>'
const options = ref({
  locale: 'zh-CN',
  theme: 'light',
  height: '100%',
  cdnUrl: 'jianji-umo://local',
  toolbar: { defaultMode: 'ribbon' },
  page: {
    layouts: ['page', 'web'],
    defaultOrientation: 'portrait',
    showBreakMarks: true
  },
  document: {
    title: '',
    content: '<p></p>',
    // 仅用于把 Umo 正文静默同步给宿主镜像；真正落盘时机完全由宿主控制（自动/手动保存）
    autoSave: { enabled: true, interval: 1000 },
    enableBubbleMenu: true,
    enableBlockMenu: true,
    enableMarkdown: true
  },
  async onSave(content, page, document) {
    const html = (content && content.html) || ''
    const isForce = forceSave
    forceSave = false
    // 仅打开笔记、内容未变时，Umo 的定时同步不应把文档标成「有未保存的修改」
    if (!isForce && html === lastSyncedHtml) {
      return { status: 'success', message: '', showMessage: false }
    }
    lastSyncedHtml = html
    // 标题由简记左侧笔记栏统一管理；page/document 含 Vue 响应式对象无法克隆，只传纯正文字符串
    window.parent.postMessage({ type: 'jianji-umo-save', html, force: isForce }, '*')
    // 定时同步静默进行；手动保存模式下绝不弹「已保存」提示，避免误以为仍在自动保存
    return isForce ? '已保存' : { status: 'success', message: '', showMessage: false }
  },
  // Umo 的 schema 要求 onFileDelete 为普通函数（[object Function]），不能是 async
  onFileDelete() {
    // 本地笔记使用内联 data URL / jianji-video://，删除节点即完成清理，无需远端删除
    return true
  },
  async onFileUpload(file) {
    if (!file) throw new Error('没有找到要上传的文件')
    const id = String(Date.now()) + Math.random().toString(36).slice(2, 6)
    if (String(file.type || '').startsWith('video/')) {
      // 视频走本地 jianji-video 协议，避免巨型 data URL 与 CORS 问题
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;,]+;base64,/, ''))
        reader.onerror = () => reject(new Error('读取视频失败'))
        reader.readAsDataURL(file)
      })
      const url = await new Promise((resolve, reject) => {
        const reqId = id
        const timer = setTimeout(() => {
          window.removeEventListener('message', onReply)
          reject(new Error('视频保存超时'))
        }, 60000)
        function onReply(event) {
          const d = event.data || {}
          if (d.type !== 'jianji-umo-upload-video-result' || d.reqId !== reqId) return
          clearTimeout(timer)
          window.removeEventListener('message', onReply)
          if (d.ok) resolve(d.url)
          else reject(new Error(d.error || '视频保存失败'))
        }
        window.addEventListener('message', onReply)
        window.parent.postMessage({ type: 'jianji-umo-upload-video', reqId, data: base64,
          mime: file.type || 'video/mp4', name: file.name || '视频.mp4' }, '*')
      })
      return { id, url, name: file.name, type: file.type, size: file.size, uploaded: true }
    }
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取文件失败'))
      reader.readAsDataURL(file)
    })
    return { id, url, name: file.name, type: file.type, size: file.size }
  }
})

const UmoHost = {
  setup() {
    onMounted(() => {
      window.JianjiUmoReady = true
      window.JianjiUmoEditor = editorRef.value
      window.parent.postMessage({ type: 'jianji-umo-ready' }, '*')
      let lastFullscreen = false
      const syncFullscreen = () => {
        const el = document.querySelector('.umo-editor-is-fullscreen')
        const active = !!el
        if (active === lastFullscreen) return
        lastFullscreen = active
        window.parent.postMessage({ type: 'jianji-umo-fullscreen', active }, '*')
      }
      const observer = new MutationObserver(syncFullscreen)
      observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'] })
      setInterval(syncFullscreen, 400)
      syncFullscreen()
      // Umo 视频节点硬编码了 crossorigin="anonymous"，本地 jianji-video:// 媒体在 CORS
      // 模式下会被 Chromium 拒绝；移除该属性后使用原生 controls 正常播放。
      const corsObserver = new MutationObserver(() => {
        document.querySelectorAll('video[crossorigin], audio[crossorigin]').forEach((el) => {
          if (el.dataset.jianjiLocalMedia) return;
          el.dataset.jianjiLocalMedia = '1';
          el.removeAttribute('crossorigin');
          el.load();
        });
      });
      corsObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['crossorigin'] });
      // 图片/文本浮动工具栏默认跟随选区定位，且被页面缩放容器的 transform 困住，
      // 密集排版时会压在正在编辑的图片上；搬运到 body 并停靠在顶部功能区下方，彻底避免遮挡。
      const dockBubbleMenus = () => {
        const toolbar = document.querySelector('.umo-toolbar')
        if (toolbar) {
          const bottom = Math.round(toolbar.getBoundingClientRect().bottom)
          if (bottom > 0) document.documentElement.style.setProperty('--jianji-toolbar-bottom', bottom + 'px')
        }
        document.querySelectorAll('.umo-editor-bubble-menu').forEach((el) => {
          if (el.parentElement === document.body) return
          el.classList.add('jianji-docked-menu')
          document.body.appendChild(el)
        })
      }
      const bubbleObserver = new MutationObserver(dockBubbleMenus)
      bubbleObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
      setTimeout(dockBubbleMenus, 300)
      dockBubbleMenus()
      const origToggle = editorRef.value && editorRef.value.toggleFullscreen
      if (origToggle) {
        editorRef.value.toggleFullscreen = (...args) => {
          const result = origToggle(...args)
          setTimeout(syncFullscreen, 30)
          return result
        }
      }
    })
    return () => h('div', { class: 'jianji-umo-host' }, [h(UmoEditor, { ref: editorRef, ...options.value })])
  }
}

function applyOptions(data) {
  const api = editorRef.value
  if (!api) return
  if (data.theme) api.setTheme(data.theme)
  if (typeof data.title === 'string') api.setDocument({ title: data.title })
  if (typeof data.content === 'string') {
    lastSyncedHtml = data.content || '<p></p>'
    api.setContent(lastSyncedHtml, { emitUpdate: false, focusPosition: false })
  }
}

window.addEventListener('message', (event) => {
  const data = event.data || {}
  if (data.type === 'jianji-umo-load') applyOptions(data)
  else if (data.type === 'jianji-umo-theme' && editorRef.value) editorRef.value.setTheme(data.theme)
  else if (data.type === 'jianji-umo-mode') manualSave = !!data.manual
  else if (data.type === 'jianji-umo-save-now' && editorRef.value) {
    forceSave = true
    editorRef.value.saveContent(false)
  }
  else if (data.type === 'jianji-umo-exit-fullscreen') {
    const api = editorRef.value;
    if ((document.fullscreenElement || document.querySelector('.umo-editor-is-fullscreen')) && api) {
      if (api.commands && api.commands.exitFullscreen) api.commands.exitFullscreen();
      else if (api.toggleFullscreen) api.toggleFullscreen();
    }
  }
  else if (data.type === 'jianji-umo-blur') {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
})

// 将视图切换快捷键与 Escape 交给宿主窗口，iframe 获得焦点时也能离开笔记页
window.addEventListener('keydown', (event) => {
  const key = String(event.key || '');
  if ((event.ctrlKey || event.metaKey) && (key === 's' || key === 'S')) {
    event.preventDefault();
    window.parent.postMessage({ type: 'jianji-umo-request-save' }, '*');
    return;
  }
  if (key === 'Escape') {
    window.parent.postMessage({ type: 'jianji-umo-keydown', key }, '*');
    return;
  }
  if ((event.ctrlKey || event.metaKey) && /^[1-6]$/.test(key)) {
    event.preventDefault();
    window.parent.postMessage({ type: 'jianji-umo-keydown', key, ctrlKey: true }, '*');
  }
});

createApp(UmoHost).mount('#umo-app')
