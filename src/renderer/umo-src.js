import { createApp, h, ref, onMounted } from 'vue'
import { UmoEditor } from '@umoteam/editor'
import '@umoteam/editor/style'

const editorRef = ref(null)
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
    autoSave: { enabled: true, interval: 3000 },
    enableBubbleMenu: true,
    enableBlockMenu: true,
    enableMarkdown: true
  },
  async onSave(content, page, document) {
    const html = (content && content.html) || ''
    const title = (document && document.title) || ''
    // page 内含 Vue 响应式对象，无法被 postMessage 结构化克隆，只传纯字符串
    window.parent.postMessage({ type: 'jianji-umo-save', html, title }, '*')
    return '已保存'
  },
  async onFileUpload(file) {
    if (!file) throw new Error('没有找到要上传的文件')
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取文件失败'))
      reader.readAsDataURL(file)
    })
    return { id: String(Date.now()) + Math.random().toString(36).slice(2, 6), url, name: file.name, type: file.type, size: file.size }
  }
})

const UmoHost = {
  setup() {
    onMounted(() => {
      window.JianjiUmoReady = true
      window.JianjiUmoEditor = editorRef.value
      window.parent.postMessage({ type: 'jianji-umo-ready' }, '*')
    })
    return () => h('div', { class: 'jianji-umo-host' }, [h(UmoEditor, { ref: editorRef, ...options.value })])
  }
}

function applyOptions(data) {
  const api = editorRef.value
  if (!api) return
  if (data.theme) api.setTheme(data.theme)
  if (typeof data.title === 'string') api.setDocument({ title: data.title })
  if (typeof data.content === 'string') api.setContent(data.content || '<p></p>', { emitUpdate: false, focusPosition: false })
}

window.addEventListener('message', (event) => {
  const data = event.data || {}
  if (data.type === 'jianji-umo-load') applyOptions(data)
  else if (data.type === 'jianji-umo-theme' && editorRef.value) editorRef.value.setTheme(data.theme)
  else if (data.type === 'jianji-umo-save-now' && editorRef.value) editorRef.value.saveContent(false)
})

createApp(UmoHost).mount('#umo-app')
