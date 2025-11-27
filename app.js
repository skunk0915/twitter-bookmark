document.addEventListener('DOMContentLoaded', () => {
    const container = document.getElementById('bookmarks-container');
    const searchInput = document.getElementById('search-input');
    const loadingState = document.getElementById('loading-state');
    const emptyState = document.getElementById('empty-state');

    let allBookmarks = [];
    // LocalStorage key for tags: { "tweet_id": ["tag1", "tag2"] }
    const STORAGE_KEY = 'twitter_bookmark_tags';
    let userTags = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const REMOVED_TAGS_KEY = 'twitter_bookmark_removed_tags';
    let removedTags = JSON.parse(localStorage.getItem(REMOVED_TAGS_KEY) || '{}');

    // Filter State
    let activeTags = new Set();
    let filterMode = 'OR'; // 'OR' or 'AND'

    // DOM Elements
    // DOM Elements
    const activeFiltersContainer = document.getElementById('active-filters');
    const activeTagsList = document.getElementById('active-tags-list');
    const filterModeToggle = document.getElementById('filter-mode-toggle');
    const clearFiltersBtn = document.getElementById('clear-filters-btn');
    const allTagsDatalist = document.getElementById('all-tags-list');
    const shuffleBtn = document.getElementById('shuffle-btn');

    // Accordion Elements
    const tagsAccordionHeader = document.getElementById('tags-accordion-header');
    const tagsAccordionContent = document.getElementById('tags-accordion-content');
    const allTagsAccordion = document.getElementById('all-tags-accordion');

    // Modal Elements
    const mergeModal = document.getElementById('merge-modal');
    const closeMergeModalBtn = document.getElementById('close-merge-modal');
    const cancelMergeBtn = document.getElementById('cancel-merge-btn');
    const confirmMergeBtn = document.getElementById('confirm-merge-btn');
    const mergeSourceTagSpan = document.getElementById('merge-source-tag');
    const mergeSearchInput = document.getElementById('merge-search-input');

    // Initialize
    init();

    function init() {
        // Check if data is loaded
        if (window.YTD && window.YTD.bookmarks && window.YTD.bookmarks.part0) {
            allBookmarks = window.YTD.bookmarks.part0;
            // Pre-process tags for performance
            allBookmarks.forEach(item => {
                item.computedTags = getTagsForTweet(item.tweet);
            });
            renderBookmarks(allBookmarks);
            updateTagDatalist();
            renderTagsAccordion(); // Initialize Accordion
            loadingState.classList.add('hidden');
        } else {
            loadingState.innerHTML = '<p>Error: No bookmark data found. Please ensure bookmarks.js (or sample_bookmarks.js) is loaded.</p>';
        }

        // Search listener
        searchInput.addEventListener('input', (e) => {
            const query = e.target.value.toLowerCase();
            filterBookmarks(query);
        });

        // Filter Controls Listeners
        filterModeToggle.addEventListener('change', (e) => {
            filterMode = e.target.checked ? 'AND' : 'OR';
            filterBookmarks(searchInput.value.toLowerCase());
        });

        clearFiltersBtn.addEventListener('click', () => {
            activeTags.clear();
            renderActiveFilters();
            renderTagsAccordion(); // Update active state in accordion
            filterBookmarks(searchInput.value.toLowerCase());
        });

        // Shuffle Listener
        shuffleBtn.addEventListener('click', shuffleBookmarks);

        // Accordion Listener
        tagsAccordionHeader.addEventListener('click', () => {
            tagsAccordionHeader.classList.toggle('active');
            tagsAccordionContent.classList.toggle('open');

            // Dynamic height for smooth transition
            if (tagsAccordionContent.classList.contains('open')) {
                tagsAccordionContent.style.maxHeight = tagsAccordionContent.scrollHeight + "px";
            } else {
                tagsAccordionContent.style.maxHeight = null;
            }
        });
    }

    // Context Menu Logic
    const contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu hidden';
    document.body.appendChild(contextMenu);

    document.addEventListener('click', () => contextMenu.classList.add('hidden'));

    function showContextMenu(e, tag, tweetId, isAuto) {
        e.preventDefault();
        contextMenu.innerHTML = '';
        contextMenu.style.top = `${e.pageY}px`;
        contextMenu.style.left = `${e.pageX}px`;
        contextMenu.classList.remove('hidden');

        const options = [
            { label: `Remove from this tweet`, action: () => removeUserTag(tweetId, tag) },
            { label: `Delete "${tag}" globally`, action: () => deleteTagGlobally(tag) },
            { label: `Rename "${tag}"`, action: () => renameTagGlobally(tag) },
            { label: `Merge "${tag}" into...`, action: () => mergeTagGlobally(tag) }
        ];

        if (isAuto) {
            // Auto-tags are now editable, just visually distinct or handled differently internally
            // contextMenu.innerHTML = '<div class="menu-item disabled">Auto-tags cannot be modified</div>';
            // return;
        }

        options.forEach(opt => {
            const item = document.createElement('div');
            item.className = 'menu-item';
            item.textContent = opt.label;
            item.addEventListener('click', () => {
                opt.action();
                // Re-render to reflect changes
                renderBookmarks(allBookmarks); // Or optimized re-render
            });
            contextMenu.appendChild(item);
        });
    }

    function deleteTagGlobally(tag) {
        if (!confirm(`Delete tag "${tag}" from ALL tweets?`)) return;

        // 1. Remove from userTags (Manual tags)
        for (const id in userTags) {
            if (userTags[id].includes(tag)) {
                userTags[id] = userTags[id].filter(t => t !== tag);
                if (userTags[id].length === 0) delete userTags[id];
            }
        }

        // 2. Add to removedTags (Auto tags)
        // We need to find which tweets HAVE this tag (auto or manual) and ensure it's removed
        // Since we already cleared manual instances, we just need to block auto instances.
        // Optimization: We can just iterate all bookmarks, check if they generate this auto-tag, and block it.
        allBookmarks.forEach(item => {
            // We can't rely on computedTags because it might be stale or circular. 
            // But actually, computedTags IS the current state.
            if (item.computedTags.includes(tag)) {
                if (!removedTags[getTweetId(item.tweet)]) removedTags[getTweetId(item.tweet)] = [];
                if (!removedTags[getTweetId(item.tweet)].includes(tag)) {
                    removedTags[getTweetId(item.tweet)].push(tag);
                }
            }
        });

        localStorage.setItem(STORAGE_KEY, JSON.stringify(userTags));
        localStorage.setItem(REMOVED_TAGS_KEY, JSON.stringify(removedTags));
        updateAllComputedTags();
    }

    function renameTagGlobally(oldTag) {
        const newTag = prompt(`Rename "${oldTag}" to:`, oldTag);
        if (!newTag || newTag === oldTag) return;

        // Strategy: For every tweet that has oldTag:
        // 1. Add newTag to userTags
        // 2. Remove oldTag (remove from userTags AND add to removedTags)

        allBookmarks.forEach(item => {
            if (item.computedTags.includes(oldTag)) {
                const tweetId = getTweetId(item.tweet);

                // Add new tag
                saveUserTag(tweetId, newTag);

                // Remove old tag
                removeUserTag(tweetId, oldTag);
            }
        });

        // Note: saveUserTag and removeUserTag update localStorage individually, 
        // which is inefficient for a loop, but safe. 
        // For better performance we could batch update, but let's stick to simple logic first.

        updateAllComputedTags();
    }

    function mergeTagGlobally(sourceTag) {
        showMergeModal(sourceTag);
    }

    function showMergeModal(sourceTag) {
        mergeSourceTagSpan.textContent = sourceTag;
        mergeSearchInput.value = '';
        mergeModal.dataset.sourceTag = sourceTag;
        mergeModal.classList.remove('hidden');
        mergeSearchInput.focus();
    }

    function hideMergeModal() {
        mergeModal.classList.add('hidden');
    }

    function performMerge(sourceTag, targetTag) {
        // Strategy: Same as rename. Find all with sourceTag, add targetTag, remove sourceTag.
        allBookmarks.forEach(item => {
            if (item.computedTags.includes(sourceTag)) {
                const tweetId = getTweetId(item.tweet);

                // Add target tag
                saveUserTag(tweetId, targetTag);

                // Remove source tag
                removeUserTag(tweetId, sourceTag);
            }
        });
        updateAllComputedTags();
    }

    // Modal Event Listeners
    closeMergeModalBtn.addEventListener('click', hideMergeModal);
    cancelMergeBtn.addEventListener('click', hideMergeModal);

    confirmMergeBtn.addEventListener('click', () => {
        const sourceTag = mergeModal.dataset.sourceTag;
        const targetTag = mergeSearchInput.value.trim();

        if (!targetTag || targetTag === sourceTag) {
            alert('Please enter a valid different tag name.');
            return;
        }

        performMerge(sourceTag, targetTag);
        hideMergeModal();
    });

    mergeSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            confirmMergeBtn.click();
        }
    });

    window.addEventListener('click', (e) => {
        if (e.target === mergeModal) {
            hideMergeModal();
        }
    });

    function updateAllComputedTags() {
        allBookmarks.forEach(item => {
            item.computedTags = getTagsForTweet(item.tweet);
        });
        updateTagDatalist();
        // Re-apply filter if active, otherwise render all
        const query = searchInput.value.toLowerCase();
        filterBookmarks(query);
    }

    function getTagsForTweet(tweet) {
        const id = tweet.id_str || tweet.id;
        const manualTags = userTags[id] || [];
        const autoTags = [];

        // 1. Hashtags from entities
        if (tweet.entities && tweet.entities.hashtags && tweet.entities.hashtags.length > 0) {
            tweet.entities.hashtags.forEach(h => autoTags.push(h.text));
        } else {
            // Fallback: Extract from text if entities are missing
            const hashtags = tweet.full_text.match(/#[^\s#.,;!?()\[\]]+/g);
            if (hashtags) {
                hashtags.forEach(t => autoTags.push(t.substring(1))); // Remove #
            }
        }

        // 2. Simple Keyword Matching (Auto-tagging)
        const text = tweet.full_text.toLowerCase();
        const keywords = {
            'AI': ['ai', 'gpt', 'llm', 'machine learning'],
            'Dev': ['javascript', 'python', 'code', 'programming', 'web', 'css', 'html'],
            'Design': ['design', 'ui', 'ux', 'figma'],
            'Recipe': ['recipe', 'cook', 'food', 'レシピ', '料理'],
            'News': ['news', 'report']
        };

        for (const [tag, words] of Object.entries(keywords)) {
            if (words.some(w => text.includes(w))) {
                if (!autoTags.includes(tag)) autoTags.push(tag);
            }
        }

        // Merge unique tags
        let tags = [...new Set([...manualTags, ...autoTags])];

        // Filter out removed tags
        const removed = removedTags[id] || [];
        tags = tags.filter(t => !removed.includes(t));

        return tags;
    }

    function getTweetId(tweet) {
        return tweet.id_str || tweet.id;
    }

    function saveUserTag(tweetId, tag) {
        if (!userTags[tweetId]) userTags[tweetId] = [];
        if (!userTags[tweetId].includes(tag)) {
            userTags[tweetId].push(tag);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(userTags));
            return true;
        }
        return false;
    }

    function removeUserTag(tweetId, tag) {
        let changed = false;

        // 1. Remove from userTags (if present)
        if (userTags[tweetId] && userTags[tweetId].includes(tag)) {
            userTags[tweetId] = userTags[tweetId].filter(t => t !== tag);
            if (userTags[tweetId].length === 0) delete userTags[tweetId];
            localStorage.setItem(STORAGE_KEY, JSON.stringify(userTags));
            changed = true;
        }

        // 2. Add to removedTags (to block auto-tags)
        // We always add it to removedTags to be safe, or we could check if it IS an auto-tag.
        // But simply blocking it is easier.
        if (!removedTags[tweetId]) removedTags[tweetId] = [];
        if (!removedTags[tweetId].includes(tag)) {
            removedTags[tweetId].push(tag);
            localStorage.setItem(REMOVED_TAGS_KEY, JSON.stringify(removedTags));
            changed = true;
        }

        if (changed) {
            // Update specific item
            const item = allBookmarks.find(b => getTweetId(b.tweet) === tweetId);
            if (item) item.computedTags = getTagsForTweet(item.tweet);
            return true;
        }
        return false;
    }

    function filterBookmarks(query) {
        if (!query && activeTags.size === 0) {
            renderBookmarks(allBookmarks);
            return;
        }

        const filtered = allBookmarks.filter(item => {
            const tweet = item.tweet;
            const text = tweet.full_text.toLowerCase();
            const tags = item.computedTags.map(t => t.toLowerCase());

            // 1. Text Search (if query exists)
            const matchesQuery = !query || text.includes(query) || tags.some(t => t.includes(query));

            // 2. Tag Filter (if activeTags exist)
            let matchesTags = true;
            if (activeTags.size > 0) {
                const activeTagsArray = Array.from(activeTags).map(t => t.toLowerCase());
                if (filterMode === 'AND') {
                    // Must have ALL active tags
                    matchesTags = activeTagsArray.every(activeTag => tags.includes(activeTag));
                } else {
                    // Must have AT LEAST ONE active tag
                    matchesTags = activeTagsArray.some(activeTag => tags.includes(activeTag));
                }
            }

            return matchesQuery && matchesTags;
        });

        renderBookmarks(filtered);
    }

    function getAllUniqueTags() {
        const tags = new Set();
        allBookmarks.forEach(item => {
            item.computedTags.forEach(t => tags.add(t));
        });
        return Array.from(tags).sort();
    }

    function updateTagDatalist() {
        const tags = getAllUniqueTags();
        allTagsDatalist.innerHTML = tags.map(t => `<option value="${t}">`).join('');
    }

    function toggleTagFilter(tag) {
        if (activeTags.has(tag)) {
            activeTags.delete(tag);
        } else {
            activeTags.add(tag);
        }
        renderActiveFilters();
        renderTagsAccordion(); // Update accordion state
        filterBookmarks(searchInput.value.toLowerCase());
    }

    function renderActiveFilters() {
        if (activeTags.size === 0) {
            activeFiltersContainer.classList.add('hidden');
            return;
        }
        activeFiltersContainer.classList.remove('hidden');

        activeTagsList.innerHTML = '';
        activeTags.forEach(tag => {
            const el = document.createElement('span');
            el.className = 'active-tag';
            el.innerHTML = `${tag} <span class="remove-tag">&times;</span>`;
            el.addEventListener('click', () => toggleTagFilter(tag));
            activeTagsList.appendChild(el);
        });
    }

    function renderTagsAccordion() {
        // Calculate tag counts
        const tagCounts = {};
        allBookmarks.forEach(item => {
            item.computedTags.forEach(tag => {
                tagCounts[tag] = (tagCounts[tag] || 0) + 1;
            });
        });

        // Sort tags by count (descending), then name
        const sortedTags = Object.keys(tagCounts).sort((a, b) => {
            const countDiff = tagCounts[b] - tagCounts[a];
            if (countDiff !== 0) return countDiff;
            return a.localeCompare(b);
        });

        allTagsAccordion.innerHTML = '';

        if (sortedTags.length === 0) {
            allTagsAccordion.innerHTML = '<p style="color: var(--secondary-text); width: 100%; text-align: center;">No tags found.</p>';
            return;
        }

        sortedTags.forEach(tag => {
            const isActive = activeTags.has(tag);
            const el = document.createElement('div');
            el.className = `tag-badge ${isActive ? 'active' : ''}`;
            el.innerHTML = `
                <span class="tag-name">${tag}</span>
                <span class="tag-count">${tagCounts[tag]}</span>
            `;
            el.addEventListener('click', () => toggleTagFilter(tag));
            allTagsAccordion.appendChild(el);
        });
    }

    function shuffleBookmarks() {
        // Fisher-Yates Shuffle
        for (let i = allBookmarks.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [allBookmarks[i], allBookmarks[j]] = [allBookmarks[j], allBookmarks[i]];
        }

        // Re-render
        // If search/filter is active, re-apply it
        filterBookmarks(searchInput.value.toLowerCase());

        // Visual feedback for shuffle button
        shuffleBtn.style.transform = 'rotate(180deg)';
        setTimeout(() => {
            shuffleBtn.style.transform = 'rotate(0deg)';
        }, 300);
    }

    function renderBookmarks(bookmarks) {
        container.innerHTML = '';

        if (bookmarks.length === 0) {
            emptyState.classList.remove('hidden');
            return;
        } else {
            emptyState.classList.add('hidden');
        }

        // Use a document fragment for performance
        const fragment = document.createDocumentFragment();

        bookmarks.forEach(item => {
            const tweet = item.tweet;
            const card = createTweetCard(tweet, item.computedTags);
            fragment.appendChild(card);
        });

        container.appendChild(fragment);
    }

    function createTweetCard(tweet, tags) {
        const el = document.createElement('article');
        el.className = 'tweet-card';
        const tweetId = tweet.id_str || tweet.id;

        const date = new Date(tweet.created_at);
        const formattedDate = date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
        const tweetUrl = `https://twitter.com/i/web/status/${tweetId}`;

        // Process text to linkify URLs and hashtags (basic implementation)
        let content = escapeHtml(tweet.full_text);

        // Replace URLs in text with links
        if (tweet.entities && tweet.entities.urls) {
            tweet.entities.urls.forEach(url => {
                content = content.replace(url.url, `<a href="${url.expanded_url}" target="_blank" rel="noopener">${url.display_url}</a>`);
            });
        }

        // Tags HTML
        const tagsHtml = tags.map(tag => {
            // Check if it's a manual tag (exists in userTags)
            const isManual = userTags[tweetId] && userTags[tweetId].includes(tag);
            return `<span class="tag ${isManual ? 'manual' : 'auto'}" data-tag="${tag}">${tag}</span>`;
        }).join('');

        // Media HTML
        let mediaHtml = '';
        if (tweet.entities && tweet.entities.media && tweet.entities.media.length > 0) {
            const mediaItems = tweet.entities.media.map(media => {
                if (media.type === 'photo') {
                    return `<div class="media-item"><img src="${media.media_url_https}" alt="Tweet image" loading="lazy"></div>`;
                } else if (media.type === 'video') {
                    // 動画の処理
                    const videoUrl = media.media_url_https || media.media_url || '';
                    const isBlob = videoUrl.startsWith('blob:');

                    // video_infoがある場合はそれを使用
                    if (media.video_info) {
                        const posterUrl = media.video_info.poster_url || media.video_info.thumbnail_url || '';
                        const thumbnailUrl = media.video_info.thumbnail_url || posterUrl;

                        if (isBlob || !videoUrl) {
                            // blob URLまたはURLがない場合は、サムネイル画像とposter URLを表示
                            return `<div class="media-item video-placeholder">
                                ${thumbnailUrl ? `<img src="${thumbnailUrl}" alt="Video thumbnail" loading="lazy">` : ''}
                                <div class="video-overlay">
                                    <svg viewBox="0 0 24 24" class="play-icon"><path d="M8 5v14l11-7z" fill="white"/></svg>
                                    ${posterUrl ? `<a href="${posterUrl}" target="_blank" class="video-link">View Video Poster</a>` : ''}
                                </div>
                            </div>`;
                        } else {
                            // 有効な動画URLがある場合
                            return `<div class="media-item"><video src="${videoUrl}" poster="${posterUrl}" controls></video></div>`;
                        }
                    } else if (!isBlob && videoUrl) {
                        // video_infoがないが有効なURLがある場合
                        return `<div class="media-item"><video src="${videoUrl}" controls></video></div>`;
                    } else {
                        // 動画情報がない場合
                        return `<div class="media-item video-placeholder">
                            <div class="video-overlay">
                                <svg viewBox="0 0 24 24" class="play-icon"><path d="M8 5v14l11-7z" fill="white"/></svg>
                                <span class="video-unavailable">Video unavailable</span>
                            </div>
                        </div>`;
                    }
                }
                return '';
            }).join('');

            mediaHtml = `<div class="tweet-media-container"><div class="media-grid">${mediaItems}</div></div>`;
        }

        el.innerHTML = `
            <div class="tweet-header">
                <div class="user-info">
                    <span class="user-name">${escapeHtml(tweet.user ? tweet.user.name : 'Unknown')}</span>
                    <span class="screen-name">@${escapeHtml(tweet.user ? tweet.user.screen_name : 'unknown')}</span>
                </div>
                <a href="${tweetUrl}" target="_blank" class="tweet-date">${formattedDate}</a>
            </div>
            <div class="tweet-text">${content}</div>
            ${mediaHtml}
            
            <div class="tags-container">
                ${tagsHtml}
                <button class="add-tag-btn" data-id="${tweetId}">+ Tag</button>
            </div>

            <div class="tweet-footer">
                <div class="tweet-stats">
                    <div class="stat-item" title="Likes">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.561-1.13-1.666-1.84-2.908-1.91zm4.187 7.69c-1.351 2.48-4.001 5.12-8.379 7.67l-.503.3-.504-.3c-4.379-2.55-7.029-5.19-8.382-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.798 2.01 1.429-1.45 3.146-2.1 4.796-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z"></path></g></svg>
                        <span>${tweet.favorite_count}</span>
                    </div>
                    <div class="stat-item" title="Retweets">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2H13v2H7.5c-2.209 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM16.5 6H11V4h5.5c2.209 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2z"></path></g></svg>
                        <span>${tweet.retweet_count}</span>
                    </div>
                </div>
                <a href="${tweetUrl}" target="_blank" class="original-link">Original Tweet ↗</a>
            </div>
        `;

        // Context Menu Handler for Tags
        el.querySelectorAll('.tag').forEach(tagEl => {
            tagEl.addEventListener('contextmenu', (e) => {
                const tag = tagEl.dataset.tag;
                const isManual = tagEl.classList.contains('manual');
                showContextMenu(e, tag, tweetId, !isManual);
            });

            // Filter on click
            tagEl.addEventListener('click', (e) => {
                const tag = tagEl.dataset.tag;
                toggleTagFilter(tag);
            });
        });

        // Add Tag Button Handler
        const addBtn = el.querySelector('.add-tag-btn');
        addBtn.addEventListener('click', () => {
            // Replace button with input
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'tag-input';
            input.placeholder = 'Tag name';
            input.setAttribute('list', 'all-tags-list'); // Add suggestion support

            const parent = addBtn.parentNode;
            parent.replaceChild(input, addBtn);
            input.focus();

            // Save handler
            const save = () => {
                const tag = input.value.trim();
                if (tag) {
                    if (saveUserTag(tweetId, tag)) {
                        // Update UI via re-render to ensure consistency
                        // Or optimized update:
                        updateAllComputedTags();
                    }
                }
                // Revert to button (if not re-rendered)
                if (parent.contains(input)) {
                    parent.replaceChild(addBtn, input);
                }
            };

            // Events
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    save();
                } else if (e.key === 'Escape') {
                    parent.replaceChild(addBtn, input);
                }
            });

            input.addEventListener('blur', () => {
                // Small delay to allow Enter key to trigger first if that was the cause
                setTimeout(save, 100);
            });
        });

        return el;
    }

    function escapeHtml(text) {
        if (!text) return '';
        return text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }
});
