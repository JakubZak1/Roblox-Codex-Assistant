-- Roblox Codex Assistant Studio plugin scaffold.
-- A future version will send prompts to a localhost backend operated by the CLI.

local toolbar = plugin:CreateToolbar("Roblox Codex Assistant")
local openButton = toolbar:CreateButton(
	"Open Assistant",
	"Open the local Roblox Codex Assistant panel",
	"rbxassetid://4458901886"
)

local widgetInfo = DockWidgetPluginGuiInfo.new(
	Enum.InitialDockState.Right,
	false,
	false,
	360,
	240,
	280,
	180
)

local widget = plugin:CreateDockWidgetPluginGui("RobloxCodexAssistantWidget", widgetInfo)
widget.Title = "Roblox Codex Assistant"

local container = Instance.new("Frame")
container.BackgroundTransparency = 1
container.Size = UDim2.fromScale(1, 1)
container.Parent = widget

local padding = Instance.new("UIPadding")
padding.PaddingTop = UDim.new(0, 12)
padding.PaddingRight = UDim.new(0, 12)
padding.PaddingBottom = UDim.new(0, 12)
padding.PaddingLeft = UDim.new(0, 12)
padding.Parent = container

local layout = Instance.new("UIListLayout")
layout.Padding = UDim.new(0, 10)
layout.SortOrder = Enum.SortOrder.LayoutOrder
layout.Parent = container

local promptBox = Instance.new("TextBox")
promptBox.ClearTextOnFocus = false
promptBox.LayoutOrder = 1
promptBox.MultiLine = true
promptBox.PlaceholderText = "Describe a Roblox code change..."
promptBox.Size = UDim2.new(1, 0, 0, 120)
promptBox.Text = ""
promptBox.TextWrapped = true
promptBox.Parent = container

local sendButton = Instance.new("TextButton")
sendButton.LayoutOrder = 2
sendButton.Size = UDim2.new(1, 0, 0, 36)
sendButton.Text = "Send to Local Assistant"
sendButton.Parent = container

local statusLabel = Instance.new("TextLabel")
statusLabel.BackgroundTransparency = 1
statusLabel.LayoutOrder = 3
statusLabel.Size = UDim2.new(1, 0, 0, 40)
statusLabel.Text = "Localhost connection is not implemented in this MVP."
statusLabel.TextWrapped = true
statusLabel.Parent = container

openButton.Click:Connect(function()
	widget.Enabled = not widget.Enabled
end)

sendButton.Activated:Connect(function()
	-- Future versions will communicate with a localhost backend here.
	warn("Roblox Codex Assistant: run the CLI from your Rojo project terminal.")
	statusLabel.Text = "Use: npx roblox-codex-assistant generate \"" .. promptBox.Text .. "\""
end)
