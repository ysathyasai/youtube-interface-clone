document.addEventListener("DOMContentLoaded", () => {
  // Get references to navigation buttons
  const homeBtn = document.getElementById("home");
  const trendingBtn = document.getElementById("trending");
  const subscriptionsBtn = document.getElementById("subscriptions");
  const libraryBtn = document.getElementById("library");
  const historyBtn = document.getElementById("history");
  const settingsBtn = document.getElementById("settings");
  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");

  // Get references to main content and sidebar
  const mainContent = document.getElementById("content");
  const menuBtn = document.getElementById("menu-btn");
  const sidebar = document.getElementById("sidebar");

  // Get references to tab content sections
  const homeContent = document.getElementById("home-content");
  const trendingContent = document.getElementById("trending-content");
  const subscriptionsContent = document.getElementById("subscriptions-content");
  const libraryContent = document.getElementById("library-content");
  const historyContent = document.getElementById("history-content");

  // Map tab ids to their corresponding content elements
  const tabContents = {
    home: homeContent,
    trending: trendingContent,
    subscriptions: subscriptionsContent,
    library: libraryContent,
    history: historyContent
  };

  // Leave this placeholder for the sample catalog. Any configured key is public
  // in the browser; never put a private credential here.
  const apiKey = "USE_YOUR_API_KEY";
  const useSampleCatalog = !apiKey.trim() || apiKey.trim() === "USE_YOUR_API_KEY";
  const sampleCatalog = [
    {title: "C++ vectors explained", channel: "Sample · Code Workshop", tag: "C++"},
    {title: "Building a CSS grid", channel: "Sample · Layout Lab", tag: "CSS", featured: true},
    {title: "A walk through the night market", channel: "Sample · City Stories", tag: "City"},
    {title: "How chess clocks work", channel: "Sample · Board Basics", tag: "Chess", featured: true},
  ];
  const renderSampleCards = (pane, videos) => {
    pane.innerHTML = '';
    const status = document.createElement('p');
    status.classList.add('sample-status');
    status.setAttribute('role', 'status');
    status.textContent = videos.length
      ? 'Sample videos · Demo only. No YouTube API key or playback.'
      : 'No sample videos match. Try C++, CSS, city, or chess.';
    pane.appendChild(status);
    if (!videos.length) return;
    const grid = document.createElement('div');
    grid.classList.add('video-grid');
    for (const {title, channel, tag} of videos) {
      const card = document.createElement('article');
      card.classList.add('video-card', 'sample-card');
      const thumbnail = document.createElement('div');
      thumbnail.classList.add('sample-thumbnail');
      thumbnail.setAttribute('aria-hidden', 'true');
      thumbnail.textContent = tag;
      const info = document.createElement('div');
      info.classList.add('sample-info');
      const heading = document.createElement('h3');
      heading.textContent = title;
      const byline = document.createElement('p');
      byline.textContent = channel;
      info.appendChild(heading);
      info.appendChild(byline);
      card.appendChild(thumbnail);
      card.appendChild(info);
      grid.appendChild(card);
    }
    pane.appendChild(grid);
  };

  const showVideoStatus = (pane, message) => {
    const status = document.createElement('p');
    status.classList.add('sample-status');
    status.setAttribute('role', 'status');
    pane.innerHTML = '';
    pane.appendChild(status);
    status.textContent = message;
    return status;
  };

  // Only fixed Home and Trending feeds use this two-entry, page-local cache.
  const feedCache = new Map();
  const feedFreshnessMs = 60_000;

  // Home and Search share a pane. Superseding either must not cancel Trending.
  const activeRequestByPane = new WeakMap();
  const requestTimeoutMs = 10_000;
  const fetchYouTubeVideos = async (url, contentElement, feed) => {
    activeRequestByPane.get(contentElement)?.cancel();
    activeRequestByPane.delete(contentElement);

    const cached = feed && feedCache.get(feed);
    if (cached && performance.now() < cached.expiresAt) {
      if (!displayVideos(cached.items, contentElement)) showVideoStatus(contentElement, 'No videos found.');
      return;
    }
    if (feed) feedCache.delete(feed);
    const status = showVideoStatus(contentElement, 'Loading videos…');
    const controller = new AbortController();
    const request = {
      cancel() {
        clearTimeout(timer);
        controller.abort();
      }
    };
    const isCurrent = () =>
      activeRequestByPane.get(contentElement) === request && !controller.signal.aborted;
    activeRequestByPane.set(contentElement, request);
    const timer = setTimeout(() => {
      if (!isCurrent()) return;
      activeRequestByPane.delete(contentElement);
      controller.abort();
      status.textContent = 'Video request timed out. Please try again.';
    }, requestTimeoutMs);

    try {
      const response = await fetch(url, {signal: controller.signal});
      if (!isCurrent()) return;
      if (!response.ok) throw new Error('Video request rejected');
      const data = await response.json();
      if (!isCurrent()) return;
      if (!Array.isArray(data?.items)) throw new Error('Invalid video response');
      if (!displayVideos(data.items, contentElement)) status.textContent = 'No videos found.';
      if (feed) feedCache.set(feed, {items: data.items, expiresAt: performance.now() + feedFreshnessMs});
    } catch {
      if (isCurrent()) status.textContent = 'Could not load videos. Please try again.';
    } finally {
      clearTimeout(timer);
      if (activeRequestByPane.get(contentElement) === request) activeRequestByPane.delete(contentElement);
    }
  };

  const firstThumbnail = (thumbnails, sizes) =>
    sizes.map(size => thumbnails?.[size]?.url).find(url => typeof url === 'string' && url.trim());
  const labelOr = (value, fallback) =>
    typeof value === 'string' && value.trim() ? value : fallback;

  // Function to display videos in the content element
  const displayVideos = (videos, contentElement) => {
    const videoGrid = document.createElement('div');
    videoGrid.classList.add('video-grid');

    // Loop through videos and create video cards
    videos.forEach(video => {
      // Search uses id.videoId; a videos resource (Trending) has a string ID.
      const videoId = typeof video?.id === 'string' ? video.id : video?.id?.videoId;
      if (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(videoId)) return;

      const videoCard = document.createElement('div');
      videoCard.classList.add('video-card');

      // Load the first few cards promptly; let the browser defer later images.
      const loading = videoGrid.children.length < 4 ? 'eager' : 'lazy';
      const {title: rawTitle, channelTitle: rawChannel, publishedAt, thumbnails} = video.snippet ?? {};
      const title = labelOr(rawTitle, 'Untitled video');
      const channelTitle = labelOr(rawChannel, 'Unknown channel');
      const previewUrl = firstThumbnail(thumbnails, ['high', 'medium', 'default', 'standard', 'maxres']);
      const avatarUrl = firstThumbnail(thumbnails, ['default', 'medium', 'high', 'standard', 'maxres']);
      const link = document.createElement('a');
      link.href = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';

      const thumbnail = document.createElement('div');
      thumbnail.classList.add('video-thumbnail');
      if (previewUrl) {
        const preview = document.createElement('img');
        preview.loading = loading;
        preview.width = 320;
        preview.height = 180;
        preview.src = previewUrl;
        preview.alt = title;
        thumbnail.appendChild(preview);
      } else {
        thumbnail.classList.add('video-thumbnail-placeholder');
        thumbnail.textContent = 'No thumbnail';
        thumbnail.setAttribute('aria-hidden', 'true');
      }

      const info = document.createElement('div');
      info.classList.add('video-info');
      if (avatarUrl) {
        const channelIcon = document.createElement('div');
        channelIcon.classList.add('channel-icon');
        const avatar = document.createElement('img');
        avatar.loading = loading;
        avatar.width = 40;
        avatar.height = 40;
        avatar.src = avatarUrl;
        avatar.alt = channelTitle;
        channelIcon.appendChild(avatar);
        info.appendChild(channelIcon);
      }

      // API labels are text, never markup.
      const labels = document.createElement('div');
      const heading = document.createElement('h3');
      heading.textContent = title;
      const channel = document.createElement('p');
      channel.textContent = channelTitle;
      labels.appendChild(heading);
      labels.appendChild(channel);
      if (typeof publishedAt === 'string' && Number.isFinite(Date.parse(publishedAt))) {
        const date = document.createElement('p');
        date.textContent = new Date(publishedAt).toLocaleDateString();
        labels.appendChild(date);
      }
      info.appendChild(labels);
      link.appendChild(thumbnail);
      link.appendChild(info);
      videoCard.appendChild(link);
      videoGrid.appendChild(videoCard);
    });

    if (!videoGrid.children.length) return false;
    contentElement.innerHTML = '';
    contentElement.appendChild(videoGrid);
    return true;
  };

  let currentSection = 'home';
  let sidebarOpen = false;
  const setSidebarOpen = open => {
    sidebarOpen = open;
    sidebar.classList.toggle('open', open);
    sidebar.inert = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) document.getElementById(currentSection).focus();
  };
  const closeSidebar = (restoreFocus = true) => {
    if (!sidebarOpen) return;
    setSidebarOpen(false);
    if (restoreFocus) menuBtn.focus();
  };

  // Keep the visual pane and navigation's current-section indicator in sync.
  const setActiveTab = activeBtnId => {
    const previous = document.getElementById(currentSection);
    previous.classList.remove('active');
    previous.removeAttribute('aria-current');
    const active = document.getElementById(activeBtnId);
    active.classList.add('active');
    active.setAttribute('aria-current', 'true');
    currentSection = activeBtnId;

    document.querySelectorAll(".tab-pane").forEach(tab => {
      tab.classList.remove("active");
    });
    tabContents[activeBtnId].classList.add("active");
  };

  const searchUrl = query => {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('type', 'video');
    url.searchParams.set('maxResults', '10');
    url.searchParams.set('q', query);
    url.searchParams.set('key', apiKey);
    return url.href;
  };

  // Event listeners for navigation buttons
  homeBtn.addEventListener("click", () => {
    setActiveTab("home");
    closeSidebar();
    if (useSampleCatalog) renderSampleCards(homeContent, sampleCatalog);
    else fetchYouTubeVideos(searchUrl("technology"), homeContent, "home");
  });

  trendingBtn.addEventListener("click", () => {
    setActiveTab("trending");
    closeSidebar();
    if (useSampleCatalog) {
      renderSampleCards(trendingContent, sampleCatalog.filter(video => video.featured));
      return;
    }
    const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&chart=mostPopular&maxResults=10&regionCode=US&key=${apiKey}`;
    fetchYouTubeVideos(url, trendingContent, "trending");
  });

  subscriptionsBtn.addEventListener("click", () => {
    setActiveTab("subscriptions");
    closeSidebar();
    // Dummy content for subscriptions as actual API requires OAuth for user-specific data
    subscriptionsContent.innerHTML = `<div class="center-content"><h2>Subscriptions</h2><p>Latest videos from channels you follow!</p></div>`;
  });

  libraryBtn.addEventListener("click", () => {
    setActiveTab("library");
    closeSidebar();
    // Dummy content for library as actual API requires OAuth for user-specific data
    libraryContent.innerHTML = `<div class="center-content"><h2>Library</h2><p>Your saved videos and playlists.</p></div>`;
  });

  historyBtn.addEventListener("click", () => {
    setActiveTab("history");
    closeSidebar();
    // Dummy content for history as actual API requires OAuth for user-specific data
    historyContent.innerHTML = `<div class="center-content"><h2>History</h2><p>Your history</p></div>`;
  });

  // Event listener for menu button to toggle sidebar
  menuBtn.addEventListener("click", () => {
    if (sidebarOpen) closeSidebar();
    else setSidebarOpen(true);
  });

  const settingsDialog = document.getElementById('settings-modal');
  settingsBtn.addEventListener('click', () => {
    if (!settingsDialog.open) settingsDialog.showModal();
  });
  settingsDialog.addEventListener('close', () => {
    if (settingsDialog.open) return;
    (sidebarOpen ? settingsBtn : menuBtn).focus();
  });

  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !sidebarOpen || settingsDialog.open) return;
    event.preventDefault();
    closeSidebar();
  });

  // Handle keyboard and button search through the same native form.
  searchForm.addEventListener("submit", event => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (query) {
      setActiveTab("home");
      closeSidebar(false);
      if (useSampleCatalog) {
        const term = query.toLowerCase();
        renderSampleCards(homeContent, sampleCatalog.filter(video => video.title.toLowerCase().includes(term)));
      } else {
        fetchYouTubeVideos(searchUrl(query), homeContent);
      }
    }
  });

  // Trigger home button click event to load home content on page load
  homeBtn.click();
});
