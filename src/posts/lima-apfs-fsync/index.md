---
draft: false
title: "Mac mini 外置 SSD 上的 Lima 磁盘 I/O 排查记录"
categories: ["技术"]
tags: ["macOS", "Lima", "APFS", "虚拟化"]
published: "2026-12-25T09:00:00+02:00"
---

## 发现问题

我把 Lima 的 Debian 开发虚拟机放在 Mac mini 的外置 NVMe SSD 上。虚拟机使用 VZ 和 RAW 镜像，客户机根分区为 ext4，宿主机存放镜像的卷为 APFS。

硬盘盒接在背面的雷电口时，Blackmagic 测得的顺序读写速度能达到 3000 MB/s 左右。但在虚拟机里解压一批小文件时，`iowait` 一度达到 99%，删除这些文件也会长时间阻塞。把同一个硬盘盒接到前面的 USB 10 Gbps 接口后，解压和删除都有明显改善。

我想弄清楚两个问题。哪些写入操作会触发阻塞？如果继续使用背面的雷电口，调整虚拟磁盘的分配方式能否缓解问题？

## 在宿主机上测 fsync

绕过虚拟机，直接在 macOS 上往普通文件里写数据。下面是当时几项测试的吞吐量，单位都是 MiB/s。

| 测试 | 背面雷电口 | 正面 USB 口 |
| --- | ---: | ---: |
| 顺序写入 | 958 | 861 |
| 4 KiB 写入 | 1026 | 726 |
| 4 KiB 写入，每次 fsync | 0.10 | 29.6 |
| 4 KiB 写入，每次 F_FULLFSYNC | 0.02 | 2.70 |

这组顺序写入和 Blackmagic 是两次独立测试。普通写入时雷电口更快，每写 4 KiB 就调用一次 `fsync` 时，前置 USB 口的吞吐量约为雷电口的 296 倍。在宿主机上直接写普通文件就能复现这种差异。

下面这段 Python 可以在宿主机和虚拟机里各跑一次。临时文件建在当前目录，测外置盘记得先切过去。我在虚拟机里用它做了后面的前后对照。

```sh
python3 - <<'PY'
import os
import tempfile
import time

with tempfile.TemporaryFile(dir=".") as f:
    start = time.perf_counter()
    for _ in range(100):
        f.write(os.urandom(4096))
        f.flush()
        os.fsync(f.fileno())
    elapsed = time.perf_counter() - start

    print(f"Total:   {elapsed:.3f} s")
    print(f"Latency: {elapsed * 10:.3f} ms")
    print(f"IOPS:    {100 / elapsed:.1f}")
PY
```

这个延迟算的是一整轮生成数据、写入和同步的平均时间。它只测普通 `fsync`，不测 macOS 的 `F_FULLFSYNC`。

## 在宿主机上比较镜像格式和写入位置

我先用 `qemu-io` 直接写 RAW 和 QCOW2 镜像。每轮写 100 次，每次 4 KiB，写完就执行一次 `flush`。三轮下来，RAW 平均用了 13.44 秒，QCOW2 只用了 0.034 秒。

但新建一个 768 KiB 的 RAW 文件，同样的测试只用了 0.032 秒。把文件逐步扩到 40 GiB，写入开头的 400 KiB 仍然很快。为区分文件大小和写入位置的影响，我又在不同偏移量上做了对照。

下面把关键对照整理成一段脚本。装好 QEMU，在外置盘上用 zsh 运行。它会新建一个临时目录，写入约 2 GiB，别拿正在用的虚拟磁盘做这个实验。

```sh
(
  set -e
  cd "$(mktemp -d ./io-test.XXXXXX)"
  pwd
  qemu-img create -f raw resized.raw 768K
  qemu-img resize -f raw resized.raw 2G
  qemu-img create -f raw -o preallocation=full full.raw 2G

  for file in resized.raw full.raw; do
    for offset in 0 512K 1M 16M 512M 1G; do
      echo "$file @ $offset"
      time (
        for i in {1..20}; do
          echo "write -P $i $offset 4096"
          echo flush
        done
      ) | qemu-io -f raw -t writeback "$file" >/dev/null
    done
  done
)
```

每个位置连续覆盖写同一个 4 KiB 块 20 次。下表是每组的总耗时，单位为秒，包含启动 `qemu-io` 的开销。

| 写入位置 | 从小文件扩容 | 完整预分配 |
| --- | ---: | ---: |
| 0 | 0.018 | 0.022 |
| 512 KiB | 0.015 | 0.016 |
| 1 MiB | 3.158 | 0.015 |
| 16 MiB | 3.601 | 0.015 |
| 512 MiB | 2.800 | 0.015 |
| 1 GiB | 2.400 | 0.014 |

从小文件扩容后，写入位置从 512 KiB 移到 1 MiB，耗时就从 0.015 秒升至 3.158 秒。完整预分配的文件在各个位置耗时相近。即使 `qemu-img map` 已显示 1 GiB 处有映射，再往原处写 20 次仍用了 3.198 秒。仅靠首次写入时的空间分配开销，解释不了重复写入时的延迟。

## 在原虚拟机上试验完整预分配

为了保留原来的开发环境，我继续使用 VZ 和 RAW，先对 40 GiB 的虚拟磁盘做了完整预分配。为减少客户机发出的 discard 请求，我在 `/etc/fstab` 里把根分区的 `discard` 改成了 `nodiscard`，又停掉了每周运行的 `fstrim.timer`。

```sh
sudo findmnt --verify
sudo mount -o remount,nodiscard /
sudo systemctl disable --now fstrim.timer
```

停用定时器的依据来自一次手动测试。第一次完整预分配后，我在虚拟机里执行了 `sudo fstrim -v /`，随后用前面的 Python 脚本复测。

| 虚拟机内的测试 | 100 次总耗时 | 平均每次 | IOPS |
| --- | ---: | ---: | ---: |
| 40 GiB 完整预分配后 | 0.421 s | 4.211 ms | 237.5 |
| 同一块虚拟盘手动 TRIM 后 | 10.120 s | 101.198 ms | 9.9 |
| 重新预分配并扩到 80 GiB 后 | 0.106 s | 1.059 ms | 944.1 |

前两行是在同一块虚拟盘上做的前后对照。第三行同时改变了容量和分配状态。当时我根据这次结果判断性能已经恢复，但这段脚本总共只追加了 400 KiB。

我在 Mac 上用到的核心命令如下。先正常关闭虚拟机，备份原盘，进入镜像目录。这里假定原盘是 40 GiB 的普通 RAW 文件，目标文件尚不存在，另有超过 80 GiB 的可用空间。

```sh
(
  set -e
  src=source.raw
  dst=allocated.raw
  test -f "$src" && test ! -e "$dst" || exit 1
  qemu-img create -f raw -o preallocation=full "$dst" 80G
  dd if="$src" of="$dst" bs=8m conv=notrunc
  sync
  qemu-img compare -f raw -F raw "$src" "$dst"
  qemu-img map -f raw "$dst"
)
```

`conv=notrunc` 用来保留新文件的长度。核对内容和空间分配后，我才换上新镜像，同时调整了 Lima 的磁盘容量，进 Debian 确认分区和文件系统也扩到了新容量。

完整预分配会占用约 80 GiB 的宿主机空间，即使 Debian 实际使用的数据量很小。这次调整保留了宿主机原有的 TRIM 和同步写入设置。

## 扩大虚拟机内的测试规模

接下来，我在原来的 VZ 虚拟机里重新测试，又新建了一台使用 QEMU 和 QCOW2 的 Debian 虚拟机，分配 2 个虚拟 CPU、2 GiB 内存和 20 GiB 磁盘。两台虚拟机先后在背面雷电口上测试。最后保持 QEMU 虚拟机配置不变，把同一个硬盘盒换到前置 USB 10 Gbps 接口，重复测试。

三次都在客户机的家目录下创建临时文件，按相同顺序执行以下操作。

1. 每次写入 1 MiB，连续写满 512 MiB，最后调用一次 `fsync`，计入总耗时。
2. 顺序读回整个文件，再随机读取 1000 个不同的 4 KiB 块。
3. 在刚才读取的 1000 个位置逐块覆盖写入，每写 4 KiB 调用一次 `fsync`。
4. 从文件末尾开始追加 1000 次，每次写入 4 KiB 后调用一次 `fsync`。

### 吞吐量和每秒操作数

| 测试 | VZ + RAW，雷电 | QEMU + QCOW2，雷电 | QEMU + QCOW2，前置 USB |
| --- | ---: | ---: | ---: |
| 顺序写入（MiB/s） | 2.01 | 2.65 | 390.08 |
| 顺序读取（MiB/s） | 4264.54 | 3530.31 | 6715.71 |
| 随机读取（IOPS） | 36605.1 | 32209.7 | 34312.3 |
| 随机覆盖写入并同步（IOPS） | 418.4 | 3854.4 | 5123.5 |
| 追加写入并同步（IOPS） | 9.3 | 140.8 | 1133.7 |

读取前，脚本通过 `POSIX_FADV_DONTNEED` 提示客户机内核丢弃文件缓存。宿主机仍可能缓存刚写入的数据。前置 USB 口上测得的 6715.71 MiB/s 已经超过接口的理论带宽，不能用来衡量 SSD 的实际读取速度。

### 单次写入和同步的延迟

下表单位为毫秒，计时范围包括写入和紧随其后的 `fsync`。

| 操作 | 配置 | 平均 | 中位数 | P95 | P99 | 最大值 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 覆盖 | VZ + RAW，雷电 | 2.390 | 0.205 | 0.841 | 1.486 | 399.712 |
| 覆盖 | QEMU + QCOW2，雷电 | 0.259 | 0.200 | 0.596 | 1.383 | 2.142 |
| 覆盖 | QEMU + QCOW2，前置 USB | 0.195 | 0.163 | 0.226 | 0.750 | 7.305 |
| 追加 | VZ + RAW，雷电 | 107.478 | 1.406 | 399.854 | 802.245 | 3598.928 |
| 追加 | QEMU + QCOW2，雷电 | 7.102 | 1.393 | 2.972 | 361.671 | 394.828 |
| 追加 | QEMU + QCOW2，前置 USB | 0.882 | 0.755 | 1.878 | 2.905 | 7.053 |

在雷电口上，两台虚拟机的追加写入中位数都在 1.4 ms 左右。差异主要出现在耗时最长的那部分请求。VZ 这一组的 P95 已接近 400 ms，最长一次约 3.6 秒。QEMU 这一组的 P95 降到了 3 ms 以内，但 P99 仍超过 360 ms。两组顺序写入都不到 3 MiB/s。原先的短测试没有覆盖大文件持续写入，也没有记录单次请求的延迟分布。

保持 QEMU 虚拟机不变，换到前置 USB 口后，写完并同步 512 MiB 文件的时间从约 193 秒缩短到 1.31 秒。1000 次追加写入中，最长一次用了 7.053 ms。

## 结果与局限

文件增长时比覆盖已有数据更容易出现长时间阻塞。追加写入可能涉及 ext4 分配新块、更新文件大小和提交日志。现有测试只记录了应用侧耗时，无法区分这些操作与宿主机镜像分配、文件系统同步和设备响应各自花了多少时间。几次延迟接近 400 ms 的整数倍，具体原因仍未确定。

两台虚拟机的虚拟化后端、镜像格式和资源配置都有差异，不能把改善单独归因于 QCOW2。也没有在同一条雷电链路上更换宿主机文件系统做对照，因此无法确认 APFS 是否是根因。

## 最终使用的配置

我保留了原来的 **VZ + 80 GiB 预分配 RAW** 开发虚拟机，把硬盘盒接到 Mac mini 前面的 **USB 10 Gbps** 接口。这样可以继续使用已有的 Debian 环境，无需迁移到 QEMU。

上表中前置 USB 口的完整测试数据来自 QEMU + QCOW2。原来的 VZ 虚拟机在前置接口上做过解压和删除测试，没有用这套 512 MiB 脚本记录同一组指标。

{% disclaimer %}
