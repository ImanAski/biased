import { createApp } from "vue";
import App from "./App.vue";
import { initCustomerBuildGuard } from "./lib/build-guard";
import { initTheme } from "./lib/theme";

initTheme();
initCustomerBuildGuard();
createApp(App).mount("#app");
