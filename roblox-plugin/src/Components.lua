local Components = {}

local COLORS = {
	background = Color3.fromRGB(25, 27, 32),
	panel = Color3.fromRGB(35, 38, 45),
	input = Color3.fromRGB(43, 47, 56),
	button = Color3.fromRGB(58, 105, 190),
	danger = Color3.fromRGB(158, 65, 69),
	secondary = Color3.fromRGB(75, 80, 92),
	text = Color3.fromRGB(235, 237, 242),
	muted = Color3.fromRGB(170, 176, 190),
}

function Components.container(parent)
	local scrolling = Instance.new("ScrollingFrame")
	scrolling.BackgroundColor3 = COLORS.background
	scrolling.BorderSizePixel = 0
	scrolling.AutomaticCanvasSize = Enum.AutomaticSize.Y
	scrolling.CanvasSize = UDim2.new()
	scrolling.ScrollBarThickness = 8
	scrolling.Size = UDim2.fromScale(1, 1)
	scrolling.Parent = parent

	local padding = Instance.new("UIPadding")
	padding.PaddingTop = UDim.new(0, 12)
	padding.PaddingRight = UDim.new(0, 12)
	padding.PaddingBottom = UDim.new(0, 12)
	padding.PaddingLeft = UDim.new(0, 12)
	padding.Parent = scrolling

	local layout = Instance.new("UIListLayout")
	layout.Padding = UDim.new(0, 8)
	layout.SortOrder = Enum.SortOrder.LayoutOrder
	layout.Parent = scrolling
	return scrolling
end

function Components.label(parent, text, options)
	options = options or {}
	local label = Instance.new("TextLabel")
	label.BackgroundTransparency = 1
	label.Font = options.font or Enum.Font.SourceSans
	label.Text = text
	label.TextColor3 = options.muted and COLORS.muted or COLORS.text
	label.TextSize = options.size or 15
	label.TextWrapped = options.wrapped ~= false
	label.TextXAlignment = Enum.TextXAlignment.Left
	label.TextYAlignment = Enum.TextYAlignment.Top
	label.AutomaticSize = Enum.AutomaticSize.Y
	label.Size = UDim2.new(1, 0, 0, options.height or 24)
	label.RichText = options.richText or false
	label.Parent = parent
	return label
end

function Components.heading(parent, text)
	return Components.label(parent, text, {
		font = Enum.Font.SourceSansBold,
		size = 18,
		height = 28,
	})
end

function Components.button(parent, text, style)
	local button = Instance.new("TextButton")
	button.BackgroundColor3 = style == "danger" and COLORS.danger
		or style == "secondary" and COLORS.secondary
		or COLORS.button
	button.BorderSizePixel = 0
	button.Font = Enum.Font.SourceSansSemibold
	button.Text = text
	button.TextColor3 = COLORS.text
	button.TextSize = 15
	button.Size = UDim2.new(1, 0, 0, 34)
	button.Parent = parent
	return button
end

function Components.box(parent, placeholder, height, readOnly)
	local box = Instance.new("TextBox")
	box.BackgroundColor3 = COLORS.input
	box.BorderSizePixel = 0
	box.ClearTextOnFocus = false
	box.Font = Enum.Font.Code
	box.MultiLine = height > 40
	box.PlaceholderText = placeholder
	box.Text = ""
	box.TextColor3 = COLORS.text
	box.PlaceholderColor3 = COLORS.muted
	box.TextSize = 14
	box.TextWrapped = height <= 140
	box.TextEditable = not readOnly
	box.TextXAlignment = Enum.TextXAlignment.Left
	box.TextYAlignment = Enum.TextYAlignment.Top
	box.Size = UDim2.new(1, 0, 0, height)
	box.Parent = parent
	return box
end

function Components.row(parent)
	local frame = Instance.new("Frame")
	frame.BackgroundTransparency = 1
	frame.AutomaticSize = Enum.AutomaticSize.Y
	frame.Size = UDim2.new(1, 0, 0, 34)
	frame.Parent = parent
	local layout = Instance.new("UIListLayout")
	layout.FillDirection = Enum.FillDirection.Horizontal
	layout.Padding = UDim.new(0, 8)
	layout.Parent = frame
	return frame
end

function Components.setHalfWidth(instance)
	instance.Size = UDim2.new(0.5, -4, 0, 34)
end

return Components
