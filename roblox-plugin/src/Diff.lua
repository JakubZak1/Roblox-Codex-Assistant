local Diff = {}

function Diff.escape(text)
	return text:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;")
end

function Diff.colorize(diff)
	local lines = {}
	for line in string.gmatch(diff or "", "[^\r\n]+") do
		local color = "#d7d7dc"
		if string.sub(line, 1, 1) == "+" and string.sub(line, 1, 3) ~= "+++" then
			color = "#82d982"
		elseif string.sub(line, 1, 1) == "-" and string.sub(line, 1, 3) ~= "---" then
			color = "#ef8585"
		elseif string.sub(line, 1, 2) == "@@" then
			color = "#81b8ef"
		end
		table.insert(lines, '<font color="' .. color .. '">' .. Diff.escape(line) .. "</font>")
	end
	return table.concat(lines, "\n")
end

function Diff.sections(diff)
	local result = {}
	local current = nil
	for line in string.gmatch((diff or "") .. "\n", "(.-)\r?\n") do
		if string.sub(line, 1, 7) == "diff --" then
			current = { title = line, lines = { line } }
			table.insert(result, current)
		elseif current then
			table.insert(current.lines, line)
		end
	end
	for _, section in ipairs(result) do
		section.text = table.concat(section.lines, "\n")
	end
	return result
end

return Diff
