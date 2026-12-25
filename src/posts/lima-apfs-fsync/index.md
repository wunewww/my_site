---
draft: false
title: "折腾 Lima 磁盘 I/O 实录：雷电跑得过 USB，解压却跑不过"
categories: ["技术"]
tags: ["macOS", "Lima", "APFS", "虚拟化"]
published: "2026-12-25T09:00:00+02:00"
---

## 发现问题

为了证明 Mac 自带的硬盘不如我买的外置 SSD，我把 Lima 虚拟机放到了外置盘上。结果好像证明反了。

虚拟机用的是 Apple 的 VZ，跑 Debian，根分区是 ext4。宿主机上存放 RAW 镜像的卷用的是 APFS。硬盘接在 Mac 背面的雷电口，Blackmagic 跑顺序读写能上 3000 MB/s，进了虚拟机，解压一批小文件能把 `iowait` 顶到 99%。我想算了，不解压了，删掉吧。删除也能卡住。

最气人的是，把同一块硬盘接到正面的 USB 10 Gbps 接口，虚拟机就好用了。前一天晚上花了好几个小时折腾线、硬盘盒和链路速率。第二天早上突然想到，要不换个虚拟磁盘格式试试？从这个念头到找到缓解办法，倒只用了半个小时。

## 在宿主机上测 fsync

绕过虚拟机，直接在 macOS 上往普通文件里写数据。下面是当时几项测试的吞吐量，单位都是 MiB/s。

| 测试 | 背面雷电口 | 正面 USB 口 |
| --- | ---: | ---: |
| 顺序写入 | 958 | 861 |
| 4 KiB 写入 | 1026 | 726 |
| 4 KiB 写入，每次 fsync | 0.10 | 29.6 |
| 4 KiB 写入，每次 F_FULLFSYNC | 0.02 | 2.70 |

这组顺序写入和 Blackmagic 是两次不同的测试。看同一行就好。普通写入时雷电还占点优势，每写 4 KiB 就等一次同步，USB 反倒快了近 300 倍。到这里，复现问题已经用不着 Lima 了。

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

### 差点就换成 QCOW2 了

我原本打算新建一台 QEMU 虚拟机。后来一想，直接拿 `qemu-io` 写两个镜像不就行了？同样写 100 次，每次 4 KiB，写完就 `flush`。三轮下来，RAW 平均用了 13.44 秒，QCOW2 只用了 0.034 秒。

差了近 400 倍，本来可以收工了。偏偏又建了个 768 KiB 的 RAW 文件，跑出来 **0.032 秒**。把它一路扩到 40 GiB，写文件开头还是快。之前的测试一直只写前 400 KiB，换个位置呢？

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

同一个文件，往后挪半个 MiB，耗时就从 15 毫秒变成了 3 秒。更奇怪的是，`qemu-img map` 已经能看到 1 GiB 处有了映射，再往原处写 20 次，还是用了 3.198 秒。单靠「头一次写要分配空间」解释不了这件事。

## 缓解办法

最后我保留了 VZ 和 RAW，给虚拟磁盘实打实地分配了 80 GiB。还得管住 Debian 里两条释放空间的途径。我在 `/etc/fstab` 里把根分区的 `discard` 改成了 `nodiscard`，又停掉了每周运行的 `fstrim.timer`。

```sh
sudo findmnt --verify
sudo mount -o remount,nodiscard /
sudo systemctl disable --now fstrim.timer
```

为什么连定时器也要停？我在第一次完整预分配后，特意在虚拟机里手动执行了一次 `sudo fstrim -v /`。再跑前面的 Python 脚本，刚修好的虚拟机又慢回去了。

| 虚拟机内的测试 | 100 次总耗时 | 平均每次 | IOPS |
| --- | ---: | ---: | ---: |
| 40 GiB 完整预分配后 | 0.421 s | 4.211 ms | 237.5 |
| 同一块虚拟盘手动 TRIM 后 | 10.120 s | 101.198 ms | 9.9 |
| 重新预分配并扩到 80 GiB 后 | 0.106 s | 1.059 ms | 944.1 |

前两行最有参考价值。最后一行是最终验收，不能据此说把容量翻倍就能快四倍。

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

`conv=notrunc` 用来保留新文件的长度。核对内容和空间分配后，我才换上新镜像，同时调整了 Lima 的磁盘容量，进 Debian 确认分区和文件系统也扩到了新容量。只想解决性能问题的话，按原容量预分配就行。

代价很直白。以后哪怕 Debian 里只用了 5 GiB，Mac 上也得给它留着整整 80 GiB。我愿意。这里改的都是客户机的空间回收策略，宿主机的 TRIM 和同步写入设置都没动。

## 根因推测

我现在最怀疑的是，APFS 处理稀疏文件的空间分配和同步写入时，在我这套外置 NVMe 设备和雷电连接上碰到了某种特别慢的情况。RAW 的虚拟地址直接对应文件偏移，QCOW2 则可以把相距很远的虚拟块放在相邻的宿主文件区域。这也许能解释最开始那组结果。QCOW2 默认按需分配，换格式并不等于完整预分配。

还有两件事没验证。我没在手动 TRIM 前后保存宿主镜像的空间映射，也没在同一条雷电链路上换个文件系统做对照。所以我能说的是，这台机器上完整预分配有效，手动 TRIM 后性能又掉了下去。究竟是哪一层出了问题，先记一笔。

那天晚上我还真想过把盘格掉换 HFS+。幸亏没动手。现在解压完文件还能顺手把它删了，我已经很满意了。

{% disclaimer %}
