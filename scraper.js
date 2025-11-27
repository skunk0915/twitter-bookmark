/**
 * Twitter Bookmark Scraper
 * 
 * 使い方:
 * 1. PCのブラウザで Twitter (X) のブックマークページ (https://twitter.com/i/bookmarks) を開く
 * 2. F12キー (または右クリック -> 検証) で開発者ツールを開き、「Console」タブを選択
 * 3. このコードをすべてコピーしてコンソールに貼り付け、Enterキーを押す
 * 4. スクロールが始まり、データ収集が完了すると JSON がクリップボードにコピーされます
 * 5. テキストエディタを開き、貼り付けて `bookmarks.js` として保存してください
 */

(async function scrapeBookmarks() {
    console.log("🚀 ブックマークの収集を開始します...");

    const bookmarks = [];
    const seenIds = new Set();
    let noNewTweetsCount = 0;
    const MAX_NO_NEW_SCROLLS = 5; // 何回スクロールしても新しいツイートがなければ終了

    // ヘルパー: 待機
    const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    // ヘルパー: ツイート要素からデータを抽出
    async function extractTweetData(article) {
        try {
            // 「もっと見る」ボタンを展開
            const textEl = article.querySelector('[data-testid="tweetText"]');

            // 「もっと見る」ボタンを展開 (メインのツイートテキスト内のみ検索)
            const showMoreButton = textEl ? textEl.querySelector('[data-testid="tweet-text-show-more-link"]') : null;
            if (showMoreButton) {
                showMoreButton.click();
                await wait(300); // クリック後の展開を待つ
            }

            const timeEl = article.querySelector('time');
            const userEl = article.querySelector('[data-testid="User-Name"]');
            const linkEl = article.querySelector('a[href*="/status/"]');

            // IDの取得 (リンクから)
            const url = linkEl ? linkEl.href : '';
            const idMatch = url.match(/status\/(\d+)/);
            const id = idMatch ? idMatch[1] : Date.now().toString(); // フォールバック

            if (seenIds.has(id)) return null;
            seenIds.add(id);

            const date = timeEl ? timeEl.getAttribute('datetime') : new Date().toISOString();
            const text = textEl ? textEl.innerText : '';
            // ユーザー情報の簡易取得
            const userInfo = userEl ? userEl.innerText.split('\n') : ['Unknown'];
            const name = userInfo[0] || 'Unknown';
            const screenName = userInfo[1] ? userInfo[1].replace('@', '') : 'unknown';

            // 統計情報の取得 (aria-label="123 likes" のような属性を探す)
            // Note: 言語設定によって "likes" や "いいね" など変わる可能性があるため、数字を含む aria-label を持つ group 要素配下を探す
            let reply = 0, retweet = 0, like = 0;

            try {
                const groups = article.querySelectorAll('[role="group"]');
                if (groups.length > 0) {
                    const statsGroup = groups[groups.length - 1]; // 通常は最後のグループがアクションバー
                    const buttons = statsGroup.querySelectorAll('[role="button"], [data-testid="reply"], [data-testid="retweet"], [data-testid="like"]');

                    buttons.forEach(btn => {
                        const label = btn.getAttribute('aria-label') || '';
                        // 数字を抽出
                        const match = label.match(/(\d+(?:,\d+)*(?:\.\d+)?(?:[KkMm])?)/);
                        if (!match) return;

                        let valStr = match[1].replace(/,/g, '');
                        let val = 0;
                        if (valStr.toLowerCase().includes('k')) {
                            val = parseFloat(valStr) * 1000;
                        } else if (valStr.toLowerCase().includes('m')) {
                            val = parseFloat(valStr) * 1000000;
                        } else {
                            val = parseInt(valStr);
                        }

                        // ラベルの内容で判定 (英語/日本語対応)
                        const lowerLabel = label.toLowerCase();
                        if (lowerLabel.includes('reply') || lowerLabel.includes('返信')) {
                            reply = val;
                        } else if (lowerLabel.includes('repost') || lowerLabel.includes('retweet') || lowerLabel.includes('リツイート')) {
                            retweet = val;
                        } else if (lowerLabel.includes('like') || lowerLabel.includes('いいね')) {
                            like = val;
                        }
                    });
                }
            } catch (e) {
                console.warn("Stats extraction failed", e);
            }

            // データ構造を bookmarks.js (window.YTD.bookmarks.part0) に合わせる
            return {
                "tweet": {
                    "id": id,
                    "id_str": id,
                    "full_text": text,
                    "created_at": date,
                    "user": {
                        "name": name,
                        "screen_name": screenName
                    },
                    "favorite_count": like,
                    "retweet_count": retweet,
                    "reply_count": reply, // 追加
                    "entities": {
                        "urls": (function () {
                            const urls = [];
                            if (textEl) {
                                textEl.querySelectorAll('a').forEach(a => {
                                    const href = a.href;
                                    if (!href.includes('twitter.com') && !href.includes('x.com') && !href.startsWith('/')) {
                                        urls.push({
                                            url: a.innerText,
                                            expanded_url: href,
                                            display_url: a.innerText
                                        });
                                    }
                                });
                            }
                            return urls;
                        })(),
                        "hashtags": (function () {
                            const tags = [];
                            if (textEl) {
                                textEl.querySelectorAll('a[href*="/hashtag/"]').forEach(a => {
                                    tags.push({ text: a.innerText.replace('#', '') });
                                });
                            }
                            return tags;
                        })(),
                        "media": (function () {
                            const media = [];
                            // 画像の抽出
                            article.querySelectorAll('img[src*="pbs.twimg.com/media"]').forEach(img => {
                                const src = img.src;
                                // オリジナルサイズの画像URLを取得
                                const originalUrl = src.replace(/&name=\w+$/, '&name=orig');
                                media.push({
                                    type: 'photo',
                                    media_url: originalUrl,
                                    media_url_https: originalUrl
                                });
                            });

                            // 動画の抽出
                            article.querySelectorAll('video').forEach(video => {
                                // poster属性から動画IDを抽出
                                const poster = video.getAttribute('poster');
                                let videoUrl = '';
                                let thumbnailUrl = poster || '';

                                if (poster && poster.includes('amplify_video_thumb')) {
                                    // poster URLから動画IDを抽出
                                    // 例: https://pbs.twimg.com/amplify_video_thumb/1991504880830410755/img/...
                                    const videoIdMatch = poster.match(/amplify_video_thumb\/(\d+)/);
                                    if (videoIdMatch) {
                                        const videoId = videoIdMatch[1];
                                        // Twitter動画の標準URL形式を構築
                                        videoUrl = `https://video.twimg.com/amplify_video/${videoId}/vid/avc1/`;
                                        // 注: 実際の動画URLは解像度によって異なるため、複数のバリエーションが存在する可能性があります
                                    }
                                } else if (poster && poster.includes('ext_tw_video_thumb')) {
                                    // 外部動画の場合
                                    const videoIdMatch = poster.match(/ext_tw_video_thumb\/(\d+)/);
                                    if (videoIdMatch) {
                                        const videoId = videoIdMatch[1];
                                        videoUrl = `https://video.twimg.com/ext_tw_video/${videoId}/pu/vid/`;
                                    }
                                } else if (poster && poster.includes('tweet_video_thumb')) {
                                    // GIF動画の場合
                                    const videoIdMatch = poster.match(/tweet_video_thumb\/(\d+)/);
                                    if (videoIdMatch) {
                                        const videoId = videoIdMatch[1];
                                        videoUrl = `https://video.twimg.com/tweet_video/${videoId}.mp4`;
                                    }
                                }

                                // 動画情報を追加
                                if (poster) {
                                    media.push({
                                        type: 'video',
                                        media_url: videoUrl || thumbnailUrl,
                                        media_url_https: videoUrl || thumbnailUrl,
                                        video_info: {
                                            thumbnail_url: thumbnailUrl,
                                            poster_url: poster
                                        }
                                    });
                                }
                            });

                            return media;
                        })()
                    }
                }
            };
        } catch (e) {
            console.error("ツイート解析エラー:", e);
            return null;
        }
    }

    // メインループ
    while (true) {
        const articles = document.querySelectorAll('article[data-testid="tweet"]');
        let newCount = 0;

        for (const article of articles) {
            const data = await extractTweetData(article);
            if (data) {
                bookmarks.push(data);
                newCount++;
            }
        }

        console.log(`現在 ${bookmarks.length} 件収集中...`);

        if (newCount === 0) {
            noNewTweetsCount++;
        } else {
            noNewTweetsCount = 0;
        }

        if (noNewTweetsCount >= MAX_NO_NEW_SCROLLS) {
            console.log("これ以上新しいツイートが見つかりません。終了します。");
            break;
        }

        // スクロール
        window.scrollBy(0, window.innerHeight * 2);
        await wait(2000); // 読み込み待ち
    }

    // 完了処理
    const jsonContent = `window.YTD = window.YTD || {};
window.YTD.bookmarks = window.YTD.bookmarks || {};
window.YTD.bookmarks.part0 = ${JSON.stringify(bookmarks, null, 2)};`;

    // クリップボードにコピー (ブラウザのセキュリティ制限で動作しない場合があるため、コンソールにも出す)
    try {
        await navigator.clipboard.writeText(jsonContent);
        console.log("✅ 完了！データがクリップボードにコピーされました。");
        console.log("テキストエディタに貼り付けて 'bookmarks.js' という名前で保存してください。");
    } catch (err) {
        console.log("⚠️ クリップボードへのコピーに失敗しました。以下のデータを手動でコピーしてください。");
        console.log(jsonContent);
    }

    alert(`収集完了！ ${bookmarks.length} 件のブックマークを取得しました。\nクリップボードにコピーされた内容を bookmarks.js として保存してください。`);

})();
