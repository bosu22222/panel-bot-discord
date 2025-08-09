const authHeader = 'Basic ' + btoa('sigma222:sigma222');
const sections = document.querySelectorAll('.section');
const tabs = document.querySelectorAll('nav button');
let ticketsInterval = null; 
const tabStatusBtn = document.getElementById('tabStatus');
const statusSection = document.getElementById('statusSection');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const restartBtn = document.getElementById('restartBtn');
const botStatusText = document.getElementById('botStatusText');
const tabTicketsBtn = document.getElementById('tabTickets');
const ticketsSection = document.getElementById('ticketsSection');
const ticketsContainer = document.getElementById('ticketsContainer');
const consoleOutput = document.getElementById('consoleOutput');
const consoleContainer = document.getElementById('consoleContainer');
const fivemStatusElement = document.getElementById('fivem-online-status');
const fivemPlayersElement = document.getElementById('fivem-players');
const fivemPeakElement = document.getElementById('fivem-peak');

function switchTab(activeTab, activeSection) {
    tabs.forEach(tab => tab.classList.remove('active'));
    sections.forEach(section => section.classList.remove('active'));
    
    activeTab.classList.add('active');
    activeSection.classList.add('active');

    if (ticketsInterval) {
        clearInterval(ticketsInterval);
        ticketsInterval = null;
    }

    if (activeTab.id === 'tabTickets') {
        refreshTickets();
        ticketsInterval = setInterval(refreshTickets, 5000); 
    }
}

tabStatusBtn.onclick = () => switchTab(tabStatusBtn, statusSection);
tabTicketsBtn.onclick = () => switchTab(tabTicketsBtn, ticketsSection);

async function requestAPI(path, options = {}) {
  options.headers = {
    ...options.headers,
    'Authorization': authHeader,
    'Content-Type': 'application/json',
  };
  const res = await fetch(path, options);
  if (!res.ok) {
      const errorData = await res.json().catch(() => ({ message: `HTTP error! status: ${res.status}` }));
      throw new Error(errorData.message || `HTTP error! status: ${res.status}`);
  }
  return await res.json();
}

async function refreshStatus() {
  try {
    const data = await requestAPI('/api/status');
    botStatusText.textContent = data.botRunning ? 'Botul este pornit.' : 'Botul este oprit.';
    botStatusText.style.borderColor = data.botRunning ? 'var(--success-color)' : 'var(--danger-color)';
  } catch (err) {
    botStatusText.textContent = 'Eroare la obtinerea statusului.';
    botStatusText.style.borderColor = 'var(--danger-color)';
    console.error(err);
  }
}

async function refreshFiveMStatus() {
    try {
        const data = await requestAPI('/api/fivem-status');
        if (data.online) {
            fivemStatusElement.textContent = 'Online';
            fivemStatusElement.className = 'status-online';
            fivemPlayersElement.textContent = data.onlinePlayers;
            fivemPeakElement.textContent = data.peakPlayers;
        } else {
            fivemStatusElement.textContent = 'Offline';
            fivemStatusElement.className = 'status-offline';
            fivemPlayersElement.textContent = '0';
        }
    } catch (err) {
        fivemStatusElement.textContent = 'Error';
        fivemStatusElement.className = 'status-offline';
        fivemPlayersElement.textContent = 'N/A';
        console.error('Eroare la refresh FiveM status:', err);
    }
}

startBtn.onclick = async () => {
  try {
    const res = await requestAPI('/api/bot/start', { method: 'POST' });
    showNotification(res.message, 'success');
    refreshStatus();
  } catch (err) {
    showNotification(err.message || 'Eroare la pornirea botului.', 'error');
  }
};

stopBtn.onclick = async () => {
  try {
    const res = await requestAPI('/api/bot/stop', { method: 'POST' });
    showNotification(res.message, 'success');
    refreshStatus();
  } catch (err) {
    showNotification(err.message || 'Eroare la oprirea botului.', 'error');
  }
};

restartBtn.onclick = async () => {
  try {
    const res = await requestAPI('/api/bot/restart', { method: 'POST' });
    showNotification(res.message, 'success');
    refreshStatus();
  } catch (err) {
    showNotification(err.message || 'Eroare la restartarea botului.', 'error');
  }
};

async function refreshTickets() {
    try {
        const tickets = await requestAPI('/api/tickets');
        const existingTicketIds = new Set([...ticketsContainer.querySelectorAll('.ticket-card')].map(card => card.dataset.ticketId));
        const newTicketIds = new Set(tickets.map(t => t.id));

        existingTicketIds.forEach(id => {
            if (!newTicketIds.has(id)) {
                const card = ticketsContainer.querySelector(`[data-ticket-id="${id}"]`);
                if (card) card.remove();
            }
        });

        if (tickets.length === 0 && ticketsContainer.children.length === 0) {
            ticketsContainer.innerHTML = 'Nu exista niciun ticket activ in acest moment.';
            return;
        }

        tickets.forEach(ticket => {
            const existingCard = ticketsContainer.querySelector(`[data-ticket-id="${ticket.id}"]`);
            
            const messagesHtml = ticket.messages.map(msg => {
                let attachmentsHtml = '';
                if (msg.attachments && msg.attachments.length > 0) {
                    attachmentsHtml = '<div class="attachments">';
                    msg.attachments.forEach(att => {
                        if (/\.(jpg|jpeg|png|gif)$/i.test(att.name)) {
                            attachmentsHtml += `<img src="${att.url}" alt="${escapeHTML(att.name)}" class="attachment-image" onclick="window.open('${att.url}', '_blank')">`;
                        } else {
                            attachmentsHtml += `<div class="attachment-file"><a href="${att.url}" target="_blank" download>${escapeHTML(att.name)}</a></div>`;
                        }
                    });
                    attachmentsHtml += '</div>';
                }
                return `
                    <div class="message">
                        <div>
                            <span class="author">${escapeHTML(msg.author)}:</span>
                            <span class="content">${escapeHTML(msg.content) || ''}</span>
                        </div>
                        ${attachmentsHtml}
                    </div>
                `;
            }).join('');

            const cardHTML = `
                <div class="ticket-header">
                    <h3>#${escapeHTML(ticket.name)}</h3>
                    <p>Creat de: ${escapeHTML(ticket.creator)}</p>
                </div>
                <div class="ticket-messages">
                    ${messagesHtml || 'Nu s-au gasit mesaje recente.'}
                </div>
                <div class="ticket-reply">
                    <input type="text" class="ticket-reply-input" placeholder="Scrie un mesaj...">
                    <button class="ticket-reply-button" data-action="reply">Trimite</button>
                </div>
                <div class="ticket-actions">
                    <button class="close-btn" data-action="close">Inchide Tichet</button>
                </div>
            `;

            if (existingCard) {
                existingCard.querySelector('.ticket-messages').innerHTML = messagesHtml || 'Nu s-au gasit mesaje recente.';
            } else {
                if (ticketsContainer.querySelector('.ticket-card') === null) {
                    ticketsContainer.innerHTML = '';
                }
                const ticketCard = document.createElement('div');
                ticketCard.className = 'ticket-card';
                ticketCard.dataset.ticketId = ticket.id;
                ticketCard.innerHTML = cardHTML;
                ticketsContainer.appendChild(ticketCard);
            }
        });

    } catch (err) {
        if(!ticketsContainer.innerHTML.startsWith('Eroare')) {
             ticketsContainer.innerHTML = `Eroare la incarcarea tichetelor: ${err.message}`;
        }
    }
}

ticketsContainer.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const action = button.dataset.action;
    const ticketCard = button.closest('.ticket-card');
    const ticketId = ticketCard.dataset.ticketId;

    if (action === 'close') {
        const ticketName = ticketCard.querySelector('h3').textContent;
        if (confirm(`Esti sigur ca vrei sa inchizi tichetul ${ticketName}?`)) {
            try {
                const res = await requestAPI(`/api/tickets/${ticketId}/close`, { method: 'POST' });
                showNotification(res.message, 'success');
                ticketCard.remove();
            } catch (err) {
                showNotification(err.message, 'error');
            }
        }
    }

    if (action === 'reply') {
        const input = ticketCard.querySelector('.ticket-reply-input');
        const message = input.value;
        if (!message) return;

        try {
            button.disabled = true;
            const res = await requestAPI(`/api/tickets/${ticketId}/reply`, {
                method: 'POST',
                body: JSON.stringify({ message: message })
            });
            showNotification(res.message, 'success');
            input.value = '';
            refreshTickets();
        } catch (err) {
            showNotification(err.message, 'error');
        } finally {
            button.disabled = false;
        }
    }
});

function showNotification(message, type = 'success', duration = 4000) {
  // --- MODIFICARE AICI: Am adaugat sunetul ---
  new Audio('/sounds/notification.mp3').play().catch(e => console.error("Eroare la redarea sunetului:", e));

  const container = document.getElementById('notification-container');
  if (!container) return;
  const notif = document.createElement('div');
  notif.classList.add('notification', type);
  notif.textContent = message;
  container.appendChild(notif);
  requestAnimationFrame(() => {
    notif.classList.add('show');
  });
  setTimeout(() => {
    notif.classList.remove('show');
    notif.addEventListener('transitionend', () => notif.remove());
  }, duration);
}

function escapeHTML(str) {
    if (typeof str !== 'string') return '';
    const p = document.createElement('p');
    p.appendChild(document.createTextNode(str));
    return p.innerHTML;
}

refreshStatus();
refreshFiveMStatus();
setInterval(refreshStatus, 15000);
setInterval(refreshFiveMStatus, 2000);

function connectWebSocket() {
  const socketUrl = `ws://${window.location.host}`;
  const socket = new WebSocket(socketUrl);
  socket.onopen = () => {
    if (consoleOutput.textContent === 'Conectare la server...') {
        consoleOutput.textContent = '[PANEL] Conectat la serverul de log-uri.';
    } else {
        consoleOutput.textContent += '\n[PANEL] Reconectat la serverul de log-uri.';
    }
    consoleContainer.scrollTop = consoleContainer.scrollHeight;
  };
  socket.onmessage = event => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === 'history') {
        consoleOutput.textContent = message.data.join('\n');
      } 
      else if (message.type === 'log') {
        if (consoleOutput.textContent === 'Conectare la server...') {
            consoleOutput.textContent = '';
        }
        consoleOutput.textContent += `\n${message.data}`;
      }
      consoleContainer.scrollTop = consoleContainer.scrollHeight;
    } catch (e) {
      console.error('Eroare la parsarea mesajului WebSocket:', e);
    }
  };
  socket.onclose = () => {
    consoleOutput.textContent += '\n[PANEL] Conexiune la server pierduta. Se reincearca in 5 secunde...';
    setTimeout(connectWebSocket, 5000);
  };
  socket.onerror = error => {
    console.error('Eroare WebSocket:', error);
    consoleOutput.textContent += '\n[PANEL] Eroare de conexiune la WebSocket.';
  };
}

connectWebSocket();