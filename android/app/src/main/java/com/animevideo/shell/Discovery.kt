package com.animevideo.shell

import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException

/** 服务端发现应答；字段与服务端 `server/src/discovery/protocol.ts` 一一对应 */
data class Announcement(
    val name: String,
    val version: String,
    val webPort: Int,
    val apiPort: Int,
    val secure: Boolean,
    val fingerprint: String?,
    val pairRequired: Boolean,
)

data class DiscoveredServer(val address: String, val announcement: Announcement)

/**
 * 局域网发现。
 *
 * 探针是固定字符串、应答是单行 JSON——都为了「不引依赖、不做协商」。应答里没有
 * 地址字段，这里用 UDP 包的来源地址：多网卡机器上「该用哪个地址连」只有内核清楚。
 *
 * 广播只在**子网广播地址**与 255.255.255.255 上各发一次：部分路由器会丢弃全局
 * 广播，只认子网广播；两者都发才覆盖得住。
 */
object Discovery {
    const val PORT = 47825
    private const val PROBE = "ANIME_VIDEO_DISCOVER/1"
    private const val SERVICE = "anime-video"
    private const val SOCKET_TIMEOUT_MS = 400
    private const val DEFAULT_TIMEOUT_MS = 1600L

    fun probe(totalMs: Long = DEFAULT_TIMEOUT_MS): List<DiscoveredServer> {
        val found = LinkedHashMap<String, DiscoveredServer>()
        DatagramSocket().use { socket ->
            socket.broadcast = true
            socket.soTimeout = SOCKET_TIMEOUT_MS
            val payload = PROBE.toByteArray(Charsets.UTF_8)
            for (target in broadcastTargets()) {
                // 某块网卡发不出去不该影响其它网卡，逐条吞掉异常
                runCatching { socket.send(DatagramPacket(payload, payload.size, target, PORT)) }
            }

            val deadline = System.currentTimeMillis() + totalMs
            while (System.currentTimeMillis() < deadline) {
                val buffer = ByteArray(2048)
                val packet = DatagramPacket(buffer, buffer.size)
                try {
                    socket.receive(packet)
                } catch (_: SocketTimeoutException) {
                    break
                }
                parse(packet)?.let { server ->
                    // 同一台机器上可能同时跑正式服务与开发服务：它们共用来源 IP，
                    // 只按 IP 去重会把其中一个覆盖掉（哪台最后应答就只剩哪台），
                    // 于是客户端永远只能看到开发态端口。按「IP + 两个端口」区分实例。
                    val key = "${server.address}:${server.announcement.webPort}:${server.announcement.apiPort}"
                    found[key] = server
                }
            }
        }
        return found.values.toList()
    }

    private fun broadcastTargets(): List<InetAddress> {
        val targets = LinkedHashMap<String, InetAddress>()
        runCatching { InetAddress.getByName("255.255.255.255") }.getOrNull()?.let {
            targets[it.hostAddress ?: "global"] = it
        }
        runCatching {
            for (nic in NetworkInterface.getNetworkInterfaces()) {
                if (!nic.isUp || nic.isLoopback) {
                    continue
                }
                for (address in nic.interfaceAddresses) {
                    if (address.address !is Inet4Address) {
                        continue
                    }
                    val broadcast = address.broadcast ?: continue
                    val key = broadcast.hostAddress ?: continue
                    targets[key] = broadcast
                }
            }
        }
        return targets.values.toList()
    }

    private fun parse(packet: DatagramPacket): DiscoveredServer? {
        val address = packet.address?.hostAddress ?: return null
        val text = String(packet.data, 0, packet.length, Charsets.UTF_8).trim()
        if (!text.startsWith("{")) {
            return null
        }
        return runCatching {
            val json = JSONObject(text)
            if (json.optString("service") != SERVICE) {
                return@runCatching null
            }
            DiscoveredServer(
                address = address,
                announcement = Announcement(
                    name = json.optString("name", SERVICE),
                    version = json.optString("version", ""),
                    webPort = json.optInt("webPort", 47823),
                    apiPort = json.optInt("apiPort", 47824),
                    secure = json.optBoolean("https", true),
                    // 服务端没签发证书时 fingerprint 是 null，JSONObject 会读成字符串 "null"
                    fingerprint = json.optString("fingerprint").takeIf {
                        it.isNotBlank() && !it.equals("null", ignoreCase = true)
                    },
                    pairRequired = json.optBoolean("pairRequired", true),
                ),
            )
        }.getOrNull()
    }
}
