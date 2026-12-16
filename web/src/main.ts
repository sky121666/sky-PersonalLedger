import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './assets/main.css'
import { useThemeStore } from './stores/theme'
import ui from '@nuxt/ui/vue-plugin'
import { connectApplicationSession } from '@/app/session'
import { installApplicationQueries } from '@/app/query'
import { installRestorationCoordination } from '@/app/restoration'
import { installOfflineAccess } from '@/modules/transactions'

const app = createApp(App)

const pinia = createPinia()

app.use(pinia)
connectApplicationSession(pinia, router)
installOfflineAccess(pinia)
installApplicationQueries(app, pinia)
installRestorationCoordination(app, pinia)
app.use(router)
app.use(ui)

// Initialize theme
const themeStore = useThemeStore()
themeStore.init()

app.mount('#app')
