chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('panel.html')
  const [tab] = await chrome.tabs.query({url})
  if (tab) return chrome.windows.update(tab.windowId, {focused:true})
  await chrome.windows.create({url,type:'popup',width:440,height:640})
})
