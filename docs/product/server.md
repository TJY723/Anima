# 在服务器常驻 Anima

适用一个人管理一个记忆库。电脑上自己用，直接选 [Windows 安装版](quick-start.md)。想让 AstrBot 在个人电脑关机后也能访问记忆，把 Anima 和 AstrBot 部署到保持在线的机器。每个服务只运行一个 Anima 实例。桌面库和服务器库独立，不会自动同步。

## 首次启动

准备有 Docker Engine 和 Docker Compose v2 的 Linux 主机，使用支持 `--wait` 的版本。先核对同版 SHA-256，解压到固定目录 `anima-server`，在该目录打开终端。

- **Linux x86-64 离线包** 带有 `image.tar`。启动脚本用 `sha256sum` 核对镜像，导入后再比对镜像 ID。仅在本机运行，无需镜像仓库或在线依赖。
- **源码包** 或仓库源码需要联网拉取固定的基础镜像与依赖，首次构建时间取决于网络和机器性能。其他架构需另行验证。两个包均不含用户数据或预设密码。

两种包使用同一条启动命令。

```sh
sh deploy/start-server.sh
```

脚本准备镜像并启动服务，等健康检查通过，随后在交互式终端显示一次性配对码。脚本没有显示码或需要新码时，执行下方最后一条命令。只有在尚未运行服务时才需要前两条。

```sh
sh deploy/start-server.sh --load-only
docker compose up -d --no-build --wait
docker compose exec anima pair
```

1. **打开页面。** 服务所在机器可以直接访问 `http://127.0.0.1:8730/`。如果在另一台电脑使用，先选下方的 SSH 隧道或 HTTPS。
2. **配对。** 在「连接服务器」粘贴刚取得的码，点「打开记忆空间」。每个码只能用一次，5 分钟失效。用完可在「更多」里锁定。会话失效或服务重启后，执行 `docker compose exec anima pair` 获取新码。
3. **试一句话。** 创建灵魂，选「喜欢举例」并保存。点「试试私聊」查看偏好，再点「换到群聊」确认这条私密偏好消失。该检查只在自己的 Anima 实例中检索。
4. **连接应用。** 到「连接应用 → 高级与令牌」按需授权。服务器无法替你写入个人电脑上的客户端配置。连接 Codex 和 Claude Code 请分别签发应用凭据。不要将管理令牌、配对码或备份发给机器人。

浏览器只保存当前标签页的短期会话，最长 16 小时。可以执行容器内指令的人能获取管理权限，请限制主机与 Docker 访问权。Compose 自动生成管理密钥，在内存文件系统中保留到容器重启。独立运行的 `anima serve --allow-remote` 仍需自行管理高强度的 `ANIMA_OWNER_TOKEN`。

## 让 DeepSeek Harness 接入

服务器包内置与 Windows 相同的 `dsh-anima-memory` 插件。请在运行 DSH 的电脑上，用 HTTPS 或本机 SSH 隧道打开 Anima。首次设置的「连接应用」和之后的「连接应用 → 常用软件」都有 DeepSeek Harness。

1. 展开 DeepSeek Harness，点「下载 DSH 插件」。打开 DSH 的「插件 → 添加插件」，粘贴下载文件的完整路径，点「安装 → 立即启用」。已装好插件可跳过。首次启用若提示刷新，点「刷新并继续」，再打开「插件 → Anima 记忆」。
2. 在 Anima 点「已安装，选择角色」。已有其他灵魂插件时保留「只补记忆」。想使用相处经历就选「角色与记忆」。默认只读角色专属记忆。若测试前面保存在「关于我」的偏好，需单独允许读取。
3. 生成一次性连接码，回到 DSH 选择本人工作区，点「连接 Anima」，粘贴并确认。这个码 5 分钟内有效，仅用一次。它包含地址，请确认 DSH 能访问该地址。不要把浏览器管理码交给插件，也不要把连接码发进聊天。
4. 在 DSH 新开对话，问「我喜欢怎么学新知识？」。Anima 显示实际返回的记忆数，角色提示不计入。启用写入前请确认用途。「只补记忆」只保存明确要求记住的短句，「角色与记忆」还会记录成功回合的用户短消息。对话内容和返回的资料可能交给 DSH 所用的模型。

若使用 SSH 隧道，请在 DSH 使用期间保持隧道连接。断开或在 Anima 撤销授权可阻止后续读取。要换角色或权限，撤销后重新配对并新开对话。已存资料与已有对话需分别在两边管理。

## 让 AstrBot 接上同一份记忆

上传独立的插件 ZIP。在「连接应用 → 聊天与网页 → QQ 和微信」选择角色、机器人和已确认的账号。插件只处理获选账号的私聊和获准的 QQ 群。生成的配对串仅限插件，5 分钟内有效，与浏览器配对码分开。详见 [AstrBot 安装和授权](../adapters/astrbot.md)。

若两个服务使用同一个由你管理的专用 Compose 网络，插件访问地址可以选 `http://anima:8730`。只有这两个可信容器才能加入这个网络。两个服务分别部署时，优先使用 HTTPS。浏览器的 SSH 隧道只负责打开管理界面，插件仍需自己的可用地址。

## 在自己的电脑打开服务器界面

**只给自己使用，先用 SSH 隧道。** 在自己电脑的终端中把下面的用户名和主机名替换成服务器信息，核实主机指纹，保持终端连接。浏览器打开 `http://127.0.0.1:18730/`。本地的 18730 和远端的 8730 可以不同。

```sh
ssh -N -L 127.0.0.1:18730:127.0.0.1:8730 user@your-server
```

**已有 HTTPS 域名时**，用受控的反向代理转发整个域名根路径，保留外部 Host 和非默认端口。保持 Compose 默认的回环发布范围。以下为同一主机上 Caddy 的独立站点示例。请自行替换示例域名，确认 DNS、证书与访问策略。不要直接覆盖已有站点配置。

```caddyfile
memory.example.org {
    reverse_proxy 127.0.0.1:8730
}
```

为需要访问的路径提供访问控制。若额外设置身份认证，请确保代理保留应用的 Authorization 请求头，且 API 不会被重定向到网页登录页。不要记录访问令牌、请求正文或带有查询内容的完整网址。服务不支持共享域名的子目录挂载。浏览器在远程明文 HTTP 页面上不会显示配对输入框。

## 数据、更新和恢复

- Compose 把数据库、附件与本机恢复点放在名为 `memory` 的项目专属数据卷里，挂载到 `/data`。容器程序文件只读。更新时保持原目录、项目名和数据卷不变。换目录或改项目名后遇到空白页面，先查 `docker compose ls` 和 `docker compose ps`。
- 服务每天自动备份一次，存在同一个数据卷的 `/data/backups`。它防误删和文件损坏，防不了整台机器或数据卷丢失，请定期另外下载一份。数据库损坏打不开时，先停下服务，再对这个数据卷运行 `anima rescue --data-dir /data`，会换回最近一份能用的备份，坏掉的文件留在 `/data/recovery`。
- 升级前到「系统设置 → 备份与用量」下载整库 ZIP。备份没有加密，应当单独保管。模型密钥不随整库 ZIP 迁移。镜像内没有桌面凭据管理器，配置云模型时，模型密钥会以明文保存在私有卷中。没有配置模型也能做本地检索和关系观察。
- 将新包解压到干净目录，用原先的 Compose 项目名、端口运行 `COMPOSE_PROJECT_NAME=原项目名 sh deploy/start-server.sh`。不要混用两版文件。服务会保留数据卷。临时停止用 `docker compose stop`，重开用 `docker compose start`。不要给日常项目使用删除卷的命令。
- 浏览器只允许下载服务器备份。**恢复到新项目**时先准备一份可信 ZIP，在相同的源码目录用一个从未使用过的项目名执行下列命令。示例使用 Linux shell、独立卷及另一个主机端口，原服务可继续运行。请先确认硬盘空间充足。

```sh
COMPOSE_PROJECT_NAME=anima-recovery sh deploy/start-server.sh --load-only
docker compose -p anima-recovery run --rm -T --no-deps anima restore-anima < /private/anima-backup.zip
ANIMA_PORT=18731 docker compose -p anima-recovery up -d --no-build --wait
docker compose -p anima-recovery exec anima pair
```

使用新端口核对记忆、项目和人物。备份错误时可以更换文件再试。恢复命令拒绝写入已有记忆库。恢复后的旧应用令牌失效，自动整理暂停，确认后再重新授权应用、配置密钥和启用整理。要长期使用恢复项目，请固定使用相同的项目名和端口。请勿让两个实例同时写入同一个数据目录。

## 常见情况

| 看到什么 | 怎么处理 |
| --- | --- |
| 端口已占用 | 改用 `ANIMA_PORT=18731 sh deploy/start-server.sh`。后续更新仍使用同一个变量。SSH 隧道右侧端口也需要同步 |
| 配对失败 | 先检查 `docker compose ps` 的健康状态，再取新码。核对使用的域名、端口与项目名 |
| 403 或网页无法保存 | 检查代理转发的 Host、协议和端口。使用 HTTPS 或回环地址，不要关闭来源检查 |
| 服务重启循环 | 查看 `docker compose logs --tail 60 anima`。核对磁盘空间、卷权限、是否有第二个写入进程以及数据库版本，分享日志前先脱敏 |
| 容器里的机器人无法连接 | 容器中的 127.0.0.1 指向自身。用可达的 HTTPS 服务地址或受信任的专用 Docker 网络 |

## 开发验收

开发者可在单独的本机 Linux Docker 引擎上运行 [隔离验收脚本](../../scripts/server/smoke.py)。脚本用随机项目名和临时数据卷演练空白部署、配对、重建、备份及恢复，结束时只释放该轮创建的测试资源。

从已提交的源码生成部署包可运行 `python scripts/server/package.py dist/deploy-check --offline`，请选用新的输出目录。构建离线版需本地 Linux x86-64 Docker 引擎。解压和部署验收请执行 `python scripts/server/distribution_smoke.py <部署包.zip>`，同目录应有与之对应的 `.zip.sha256`。两种包要分别验证。

在源码根目录另可运行 `python scripts/server/proxy_smoke.py`，通过测试容器里的 Caddy 验证 [HTTPS](https://caddyserver.com/docs/automatic-https) 与专用网络。测试 CA 只传给一次性的客户端，不改变主机信任库。长时间测试使用 `python scripts/server/endurance.py --seconds 60300 --interval 180 --report dist/compose-check.json`。请使用独立的报告路径和已准备好的开发环境。

参考 [Docker 端口发布](https://docs.docker.com/engine/network/port-publishing/)、[Compose 网络](https://docs.docker.com/compose/how-tos/networking/)和 [Caddy 反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。
