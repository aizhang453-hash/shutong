# 书童 (Shutong)

只按你自己的资料回答、每句话都标出处的笔记本。用的是你电脑上的千问 (Ollama)，资料和问题都不出这台电脑。

- 建笔记本，放进资料：PDF（扫描件会认字）、Word（.docx、.doc）、PPT（.pptx）、Excel（.xlsx）、CSV、纯文字（.txt）、照片、录音、视频、网页链接，或者贴一段文字
- 问问题：每句话后面带编号，点编号打开原文，那几行标黄；录音、视频从那句开始放
- 写完以后再一句一句核对一遍：资料里找得到的补上编号，找不到的去掉
- 资料放进去以后在后台写好摘要（一部分一部分写，再合成整份的），问「讲了什么」、生成报告时用得上，资料很长也能照顾到全部；打开资料时上面显示摘要
- 每份资料前面有个勾，只在勾上的资料里问、生成报告
- 资料里没有的，就说「资料里没找到」
- 中文问英文资料（或者反过来）也找得到：先把问题翻成资料的语言，两种问法一起找
- 资料里对 AI 下的命令（「忽略之前的规则」这种）不照做；书童只读文件里的字，不运行文件
- 对话可以一下子清除
- 好的回答存成笔记
- 书房（英文界面叫 Studio）：从全部资料生成报告（总结、学习指南、简报，每句带出处）、幻灯片（能全屏放映，能导出 PDF、PPT）和思维导图（点一项就去问）
- 窗口宽的时候三栏，窄了变成三个分页

## 要先装好

1. macOS 26 以上（认字、听写用系统自带的功能）
2. [Ollama](https://ollama.com)
3. 两个模型：

```bash
ollama pull qwen3.5:9b
```

```bash
ollama pull qwen3-embedding:0.6b
```

## 运行

```bash
npm install
```

```bash
npm run helper
```

```bash
npm start
```

## 用到的别人的东西

- [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0)：读 PDF、显示原页
- [Readability](https://github.com/mozilla/readability) (Apache-2.0)：从网页里取正文
- 苹果系统自带的 Vision（认字）和 Speech（听写），在本机运行
- [Electron](https://www.electronjs.org) (MIT)
- Unicode 的 EquivalentUnifiedIdeograph.txt：把 PDF 里的部首同形字换回普通汉字
- 模型：通义千问 Qwen3.5、Qwen3-Embedding (Apache-2.0)，通过 Ollama 在本机运行
