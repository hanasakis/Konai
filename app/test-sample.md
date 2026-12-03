Konai 自测文档
====================
## 1. 标题与段落

# 一级标题 H1
## 二级标题 H2
### 三级标题 H3
#### 四级标题 H4
##### 五级标题 H5
###### 六级标题 H6

普通段落，包含 **粗体**、*斜体*、***粗斜体***、~~删除线~~、`行内代码`、[链接](https://example.com) 与 ![图片](sample.png)。

行内数学 $E=mc^2$ 与块级数学：

$$\int_0^1 x^2 dx = \frac{1}{3}$$

LaTeX 分隔符：\(a^2+b^2=c^2\) 与 \[\sum_{i=1}^{n} i\]。

## 2. 列表与任务

- 无序项一
- 无序项二
  - 嵌套项
1. 有序项一
2. 有序项二

- [x] 已完成的任务
- [ ] 未完成的任务

## 3. 表格

| 左对齐 | 居中 | 右对齐 |
| :--- | :---: | ---: |
| a | b | c |
| 1 | 2 | 3 |

## 4. 引用与 Alert

> 一级引用
>> 嵌套引用

> [!NOTE]
> 这是一个 NOTE 提示。

> [!WARNING]
> 这是一个 WARNING 警告。

## 5. 代码块

```js
function add(a, b) {
  return a + b;
}
console.log(add(1, 2));
```

```python
def f(x):
    return x * 2
```

## 6. 图表

```mermaid
graph LR
  A[开始] --> B{判断}
  B -->|是| C[结果一]
  B -->|否| D[结果二]
```

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as 服务器
  U->>S: 请求
  S-->>U: 响应
```

## 7. 其他

脚注示例[^1] 与另一个[^note]。

[^1]: 这是第一个脚注。
[^note]: 这是第二个脚注。

[toc]

==高亮== 与 H~2~O 与 X^2^ 与 :smile: :rocket:。

<div align="center">行内 HTML 块</div>

<!-- 这是注释 -->
