import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import vueJsx from '@vitejs/plugin-vue-jsx';
import VueRouter from 'vue-router/vite';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers';
import { getPathAlias } from './vite/alias.ts';
import config from '../shared/config-parser.ts';
import { injectCsrfHtml } from '../shared/csrf-secret.ts';

/**
 * 开发期把 CSRF 令牌随页面注入。
 *
 * 只做一件事：把 `index.html` 交给服务端同一份实现（`shared/csrf-secret` 的
 * `injectCsrfHtml()`）处理。令牌不单独开接口，随文档下发；发布后由
 * `server/cli/web.ts` 走完全相同的函数，开发与发布的签名规则不会分叉。
 *
 * 数据目录沿用 `getDataDirectory()` 的开发态规则（服务目录），允许
 * `ANIME_VIDEO_DATA_DIR` 覆盖——与运行时读的是同一份密钥文件。
 */
function csrfToken(): Plugin {
	const dataDirectory = process.env.ANIME_VIDEO_DATA_DIR
		? path.resolve(process.env.ANIME_VIDEO_DATA_DIR)
		: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../server');
	return {
		name: 'anime-video:csrf-token',
		// 只在开发服务注入：构建产物不能带死一个构建期的令牌，发布后由
		// server/cli/web.ts 在每次返回 index.html 时注入新的
		apply: 'serve',
		transformIndexHtml(html) {
			return injectCsrfHtml(html, dataDirectory);
		},
	};
}

// https://vite.dev/config/
export default defineConfig(({ command }) => {
	const define = {
		__APP_CONFIG__: JSON.stringify(config),
	};

	return {
		plugins: [
			getPathAlias(),
			csrfToken(),
			VueRouter({
				dts: 'typed-router.d.ts',
				routesFolder: 'src/views',
				/**
				 * 给 id 参数加约束：系列与季的 id 都是 32 位十六进制，提前挡住 `/season/abc`、
				 * `/<id>/<name>` 里的非法 id。
				 *
				 * 必须是幂等的：路由文件热更新时插件会在「已加过约束」的路径上再调一次，
				 * 直接 replace 会拼成 `:seasonId([...])([...])`——要 64 位才匹配，
				 * 正常地址全部落空，页面看起来是空白（不报错，最难查）。
				 */
				extendRoute(route) {
					const constrain = (path: string, param: string) =>
						path.includes(`:${param}(`) ? path : path.replace(`:${param}`, `:${param}([a-fA-F0-9]{32})`);
					route.path = constrain(constrain(route.path, 'seriesId'), 'seasonId');
				},
			}),
			vue(),
			vueJsx(),
			AutoImport({
				resolvers: [ElementPlusResolver()],
				imports: ['vue', 'vue-router', 'pinia', { 'status-ref/vue': ['useVueStatusRef'] }],
				dts: 'auto-imports.d.ts',
			}),
			Components({
				resolvers: [ElementPlusResolver()],
				dirs: ['src/components'],
				globsExclude: ['src/components/**/layouts/**/*.vue'],
				extensions: ['vue', 'tsx'],
				deep: true,
				dts: 'components.d.ts',
			}),
		],
		server: {
			/**
			 * 绑定到所有网卡：手机、模拟器（10.0.2.2 走宿主机 IPv4）都要能打开开发页面。
			 * 默认只监听 localhost，在部分机器上会解析成 `::1`，模拟器从 IPv4 侧根本连不上。
			 */
			host: true,
			/**
			 * 端口优先取 `WEB_PORT`（`front.cmd` 注入 3021），与 API 广播给客户端的 webPort 保持一致；
			 * 没注入时用配置里的 devWebPort（5173）。
			 *
			 * 两者不一致的后果很隐蔽：发现广播里说的是 3021，实际 vite 在 5173，
			 * 客户端按 3021 去连必然失败。
			 */
			port: Number(process.env.WEB_PORT) || config.web.devWebPort,
			// 端口被占用时直接失败，不静默换端口——换了端口就等于广播里那个值又变成错的
			strictPort: true,
			fs: {
				allow: [path.resolve(searchForWorkspaceRoot(process.cwd()), '..')],
			},
		},
		define: command === 'build' ? {} : define,
	};
});
